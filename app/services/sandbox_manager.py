"""Sandbox Manager — orchestrates sandbox lifecycle with resource enforcement.

Integrates SandboxRuntime with database-backed session management.
Enforces resource limits per sandbox level and handles session timeouts.
Thread-safe via asyncio.Lock for multi-tenant concurrent access.
"""
import asyncio
import logging
from datetime import datetime, timezone, timedelta

from app.models.sandbox_session import SandboxLevel, SessionStatus

logger = logging.getLogger(__name__)

# Resource limits per sandbox level
RESOURCE_LIMITS = {
    SandboxLevel.L0.value: {
        "cpu_cores": 1,
        "memory_mb": 256,
        "disk_mb": 512,
        "max_timeout_seconds": 3600,  # 1h
        "network": False,
    },
    SandboxLevel.L1.value: {
        "cpu_cores": 4,
        "memory_mb": 4096,
        "disk_mb": 10240,
        "max_timeout_seconds": 86400,  # 24h
        "network": False,
    },
    SandboxLevel.L2.value: {
        "cpu_cores": 2,
        "memory_mb": 1024,
        "disk_mb": 5120,
        "max_timeout_seconds": 14400,  # 4h
        "network": False,
    },
    SandboxLevel.L3.value: {
        "cpu_cores": 1,
        "memory_mb": 512,
        "disk_mb": 1024,
        "max_timeout_seconds": 7200,  # 2h
        "network": False,
    },
    SandboxLevel.GVISOR.value: {
        "cpu_cores": 2,
        "memory_mb": 1024,
        "disk_mb": 2048,
        "max_timeout_seconds": 14400,  # 4h
        "network": False,
    },
    SandboxLevel.K8S.value: {
        "cpu_cores": 1,
        "memory_mb": 512,
        "disk_mb": 1024,
        "max_timeout_seconds": 7200,  # 2h
        "network": False,
    },
}


def get_resource_limits(sandbox_level: str) -> dict:
    """Get resource limits for a sandbox level."""
    return RESOURCE_LIMITS.get(sandbox_level, RESOURCE_LIMITS[SandboxLevel.L3.value])


def validate_resource_limits(sandbox_level: str, requested_limits: dict | None) -> dict:
    """Validate and clamp requested resource limits to level maximums.

    Returns the effective resource limits dict.
    """
    level_limits = get_resource_limits(sandbox_level)
    if not requested_limits:
        return level_limits

    effective = level_limits.copy()
    if "cpu_cores" in requested_limits:
        effective["cpu_cores"] = min(requested_limits["cpu_cores"], level_limits["cpu_cores"])
    if "memory_mb" in requested_limits:
        effective["memory_mb"] = min(requested_limits["memory_mb"], level_limits["memory_mb"])
    if "disk_mb" in requested_limits:
        effective["disk_mb"] = min(requested_limits["disk_mb"], level_limits["disk_mb"])
    return effective


def is_session_expired(session) -> bool:
    """Check if a session has exceeded its timeout."""
    if session.status in (SessionStatus.COMPLETED.value, SessionStatus.TERMINATED.value, SessionStatus.FAILED.value):
        return False
    if not session.created_at:
        return False

    # SQLite DateTime(timezone=True) round-trips as naive — normalise to UTC
    # so the comparison never fails with a naive/aware mismatch.
    created = session.created_at
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    elapsed = datetime.now(timezone.utc) - created
    # Round 39: POST /{id}/refreshes grants extra wall-clock seconds beyond
    # the base timeout; total extension is capped by the refresh endpoint.
    # int-coerce defensively: session-like test doubles (MagicMock) auto-create
    # attributes, so getattr's default never fires for them.
    try:
        extended = int(getattr(session, "extended_seconds", 0) or 0)
    except (TypeError, ValueError):
        extended = 0
    timeout = timedelta(seconds=int(session.timeout_seconds) + extended)
    return elapsed > timeout


def attestation_required_for_level(sandbox_level: str) -> bool:
    """Levels that must present TEE attestation before key distribution (P0-9)."""
    return sandbox_level in {SandboxLevel.L1.value, SandboxLevel.L2.value}


def attestation_from_provision(provision_result: dict) -> bytes | None:
    """Extract the raw attestation quote bytes from a provision result."""
    quote = (provision_result or {}).get("attestation_quote")
    if isinstance(quote, bytes):
        return quote
    if isinstance(quote, str) and quote:
        return quote.encode("utf-8")
    return None


def attestation_from_session(session) -> bytes | None:
    """Extract the stored attestation quote for a sandbox session."""
    limits = getattr(session, "resource_limits", None) or {}
    record = limits.get("attestation") if isinstance(limits, dict) else None
    if not isinstance(record, dict):
        return None
    quote = record.get("quote")
    if isinstance(quote, bytes):
        return quote
    if isinstance(quote, str) and quote:
        return quote.encode("utf-8")
    return None


sandbox_manager = None
_manager_lock = asyncio.Lock()

# Per-tenant resource quota tracking
# Key: user_id, Value: dict with aggregated resource usage
# W3: the local dict stays the synchronous read path for the existing
# callers; every mutation is written through to the Redis hash
# ``cds:tenant_quota:{user_id}`` so usage survives restarts and is visible
# to replicas. restore_tenant_quotas() seeds the dict back from Redis.
_tenant_quotas: dict[str, dict] = {}
TENANT_QUOTA_KEY_PREFIX = "cds:tenant_quota:"
TENANT_DEFAULTS = {
    "max_sessions": 5,
    "max_cpu_cores": 8,
    "max_memory_mb": 8192,
    "max_disk_mb": 20480,
}

_QUOTA_INT_FIELDS = (
    "max_sessions",
    "max_cpu_cores",
    "max_memory_mb",
    "max_disk_mb",
    "used_cpu_cores",
    "used_memory_mb",
    "used_disk_mb",
)


def get_tenant_quota(user_id: str) -> dict:
    """Get or create tenant resource quota."""
    if user_id not in _tenant_quotas:
        _tenant_quotas[user_id] = TENANT_DEFAULTS.copy()
    return _tenant_quotas[user_id]


async def _persist_tenant_quota(user_id: str) -> None:
    """Write the current local usage snapshot to Redis (best-effort)."""
    try:
        from app.core.redis import get_redis

        redis = await get_redis()
        quota = _tenant_quotas.get(user_id)
        if quota is None:
            await redis.delete(TENANT_QUOTA_KEY_PREFIX + user_id)
            return
        await redis.hset(
            TENANT_QUOTA_KEY_PREFIX + user_id,
            mapping={k: str(v) for k, v in quota.items()},
        )
    except Exception as e:
        logger.warning("Tenant quota persist failed for %s: %s", user_id, e)


def _schedule_quota_persist(user_id: str) -> asyncio.Task | None:
    """Fire-and-forget write-through; tracked in _persist_tasks for flushing."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return None
    task = loop.create_task(_persist_tenant_quota(user_id))
    _persist_tasks.add(task)
    task.add_done_callback(_persist_tasks.discard)
    return task


_persist_tasks: set[asyncio.Task] = set()


async def flush_quota_persistence() -> None:
    """Await all pending write-through tasks (determinism for tests/shutdown)."""
    if _persist_tasks:
        await asyncio.gather(*list(_persist_tasks), return_exceptions=True)


def update_tenant_usage(user_id: str, cpu_cores: int = 0, memory_mb: int = 0, disk_mb: int = 0):
    """Update aggregated resource usage for a tenant."""
    quota = get_tenant_quota(user_id)
    quota["used_cpu_cores"] = quota.get("used_cpu_cores", 0) + cpu_cores
    quota["used_memory_mb"] = quota.get("used_memory_mb", 0) + memory_mb
    quota["used_disk_mb"] = quota.get("used_disk_mb", 0) + disk_mb
    _schedule_quota_persist(user_id)


def check_tenant_quota(user_id: str, cpu_cores: int, memory_mb: int, disk_mb: int) -> tuple[bool, str]:
    """Check if a tenant has enough quota for a new session.

    Returns (allowed, reason).
    """
    quota = get_tenant_quota(user_id)
    used_cpu = quota.get("used_cpu_cores", 0)
    used_mem = quota.get("used_memory_mb", 0)
    used_disk = quota.get("used_disk_mb", 0)

    if used_cpu + cpu_cores > quota["max_cpu_cores"]:
        return False, f"CPU quota exceeded ({used_cpu}/{quota['max_cpu_cores']} cores)"
    if used_mem + memory_mb > quota["max_memory_mb"]:
        return False, f"Memory quota exceeded ({used_mem}/{quota['max_memory_mb']} MB)"
    if used_disk + disk_mb > quota["max_disk_mb"]:
        return False, f"Disk quota exceeded ({used_disk}/{quota['max_disk_mb']} MB)"
    return True, ""


def release_tenant_usage(user_id: str, cpu_cores: int = 0, memory_mb: int = 0, disk_mb: int = 0):
    """Release aggregated resource usage for a tenant (on session terminate)."""
    quota = get_tenant_quota(user_id)
    quota["used_cpu_cores"] = max(0, quota.get("used_cpu_cores", 0) - cpu_cores)
    quota["used_memory_mb"] = max(0, quota.get("used_memory_mb", 0) - memory_mb)
    quota["used_disk_mb"] = max(0, quota.get("used_disk_mb", 0) - disk_mb)
    _schedule_quota_persist(user_id)


async def restore_tenant_quotas() -> int:
    """Load persisted per-tenant usage from Redis into the local cache.

    Restart-recovery path: returns how many tenants were restored.
    """
    from app.core.redis import get_redis

    redis = await get_redis()
    restored = 0
    async for key in redis.scan_iter(match=f"{TENANT_QUOTA_KEY_PREFIX}*"):
        user_id = key[len(TENANT_QUOTA_KEY_PREFIX):]
        data = await redis.hgetall(key)
        if not data:
            continue
        quota = TENANT_DEFAULTS.copy()
        for field in _QUOTA_INT_FIELDS:
            if field in data:
                try:
                    quota[field] = int(float(data[field]))
                except (TypeError, ValueError):
                    pass
        _tenant_quotas[user_id] = quota
        restored += 1
    return restored


async def rebuild_tenant_quotas(db) -> int:
    """Recompute per-tenant usage from non-terminal sessions in the DB.

    Redis-loss recovery path: the DB is the source of truth for what is
    currently running. Returns the number of tenants with usage.
    """
    from sqlalchemy import select

    from app.models.sandbox_session import SandboxSession, SessionStatus

    active_states = [
        SessionStatus.PENDING.value,
        SessionStatus.PROVISIONING.value,
        SessionStatus.RUNNING.value,
        SessionStatus.SUSPENDED.value,
    ]
    result = await db.execute(
        select(SandboxSession).where(SandboxSession.status.in_(active_states))
    )
    sessions = result.scalars().all()

    usage: dict[str, dict[str, int]] = {}
    for session in sessions:
        user_key = str(session.user_id)
        limits = session.resource_limits if isinstance(session.resource_limits, dict) else {}
        bucket = usage.setdefault(user_key, {"used_cpu_cores": 0, "used_memory_mb": 0, "used_disk_mb": 0})
        bucket["used_cpu_cores"] += int(limits.get("cpu_cores", 0) or 0)
        bucket["used_memory_mb"] += int(limits.get("memory_mb", 0) or 0)
        bucket["used_disk_mb"] += int(limits.get("disk_mb", 0) or 0)

    touched = set(usage)
    touched.update(_tenant_quotas)
    for user_id in touched:
        quota = get_tenant_quota(user_id)
        for field in ("used_cpu_cores", "used_memory_mb", "used_disk_mb"):
            quota[field] = usage.get(user_id, {}).get(field, 0)
        await _persist_tenant_quota(user_id)
    return len(usage)


async def get_sandbox_manager():
    """Lazy-init sandbox manager with thread-safe singleton."""
    global sandbox_manager
    if sandbox_manager is None:
        async with _manager_lock:
            if sandbox_manager is None:  # Double-check after acquiring lock
                from app.services.sandbox_runtime import SandboxRuntime
                sandbox_manager = SandboxRuntime()
    return sandbox_manager
