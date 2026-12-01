import { useEffect, useState } from 'react';
import { Typography } from 'antd';
import type { SandboxSession } from '../../types/models';
import type { SessionLogEntry } from '../../services/sandboxApi';
import { formatDuration } from './sessionWorkbench';

const { Text } = Typography;

const QUIET_STATUS: Record<string, { label: string; dot: string }> = {
  pending: { label: '准备中', dot: '#0071e3' },
  key_distributing: { label: '准备中', dot: '#0071e3' },
  provisioning: { label: '启动中', dot: '#0071e3' },
  ready: { label: '已就绪', dot: '#248a3d' },
  running: { label: '运行中', dot: '#248a3d' },
  suspended: { label: '已冻结', dot: '#b25000' },
  completed: { label: '已完成', dot: '#6e6e73' },
  terminated: { label: '已销毁', dot: '#6e6e73' },
  revoked: { label: '已吊销', dot: '#d70015' },
  failed: { label: '异常', dot: '#d70015' },
};

/**
 * Quiet Apple-style status capsule: single color dot, human label, live elapsed timer.
 * Removes internal state machine jargon and raw JSON error alerts.
 */
export default function SessionStatusStrip({
  session,
}: {
  session: SandboxSession;
  auditTail?: SessionLogEntry[];
}) {
  const started = session.started_at ? new Date(session.started_at).getTime() : null;
  const ended = session.ended_at ? new Date(session.ended_at).getTime() : null;
  const created = session.created_at ? new Date(session.created_at).getTime() : null;

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ended !== null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ended]);

  const elapsedMs = (started ?? created) !== null ? (ended ?? now) - (started ?? created)! : null;
  const meta = QUIET_STATUS[session.status] ?? { label: session.status, dot: '#6e6e73' };

  return (
    <div className="cds-status-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <span className="cds-status-pill">
          <span className="cds-status-dot" style={{ background: meta.dot }} />
          {meta.label}
        </span>
        {session.status === 'failed' && session.error_message && (
          <Text type="danger" style={{ fontSize: 13 }}>
            {session.error_message}
          </Text>
        )}
      </div>
      <Text type="secondary" style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
        {formatDuration(elapsedMs)}
      </Text>
    </div>
  );
}
