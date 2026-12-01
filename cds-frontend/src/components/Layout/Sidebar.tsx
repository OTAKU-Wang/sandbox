import { Menu } from 'antd';
import {
  AppstoreOutlined,
  DatabaseOutlined,
  CloudServerOutlined,
  SafetyOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { useNavigate, useLocation } from 'react-router-dom';
import type { MenuProps } from 'antd';
import { useAuthStore } from '../../stores/authStore';
import { hasAnyRole, normalizeUserRole, ROLE_GROUPS, type RoleLike } from '../../utils/roles';
import { UserRole } from '../../types/enums';

/**
 * Apple-style closed-loop IA: 4 core business domains + collapsible System Settings.
 * Removes raw K8s infrastructure pages from the product navigation to reduce cognitive load.
 */
function getMenuItems(role?: RoleLike): MenuProps['items'] {
  const normalizedRole = normalizeUserRole(role);
  const items: MenuProps['items'] = [
    { key: '/', icon: <AppstoreOutlined />, label: '概览' },
  ];

  // 1. 数据与合约（发现 · 上架 · 签约）
  const dataContractChildren: MenuProps['items'] = [];
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.catalogReaders)) {
    dataContractChildren.push({ key: '/catalog', label: '数据目录' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.productReaders)) {
    dataContractChildren.push({ key: '/data-products', label: '我的数据' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.contractReaders)) {
    dataContractChildren.push({ key: '/contracts', label: '合约' });
  }
  if (dataContractChildren.length > 0) {
    items.push({
      key: 'domain-data-contracts',
      icon: <DatabaseOutlined />,
      label: '数据与合约',
      children: dataContractChildren,
    });
  }

  // 2. 沙箱（统一计算与开发入口）
  const sandboxChildren: MenuProps['items'] = [];
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.sandboxReaders)) {
    sandboxChildren.push({ key: '/sandbox-sessions', label: '沙箱列表' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.devSandboxUsers)) {
    sandboxChildren.push({ key: '/dev-sandbox', label: '产品开发' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.trainingUsers)) {
    sandboxChildren.push({ key: '/training', label: '模型训练' });
  }
  if (sandboxChildren.length > 0) {
    items.push({
      key: 'domain-sandbox',
      icon: <CloudServerOutlined />,
      label: '沙箱',
      children: sandboxChildren,
    });
  }

  // 3. 交付与安全（审批交付 · 审计验真）
  const deliverySecurityChildren: MenuProps['items'] = [];
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.outputControlReaders)) {
    deliverySecurityChildren.push({ key: '/output-control', label: '输出审批' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.auditReaders)) {
    deliverySecurityChildren.push({ key: '/audit', label: '审计与证明' });
  }
  if (deliverySecurityChildren.length > 0) {
    items.push({
      key: 'domain-security',
      icon: <SafetyOutlined />,
      label: '交付与安全',
      children: deliverySecurityChildren,
    });
  }

  // 4. 系统设置（低频运维、节点健康、密钥身份与权限）
  const systemChildren: MenuProps['items'] = [];
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.monitoringReaders)) {
    systemChildren.push({ key: '/monitoring', label: '节点与运行' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.identityManagers)) {
    systemChildren.push({ key: '/identity/keys', label: '密钥与身份' });
  }
  if (hasAnyRole(normalizedRole, ROLE_GROUPS.connectorManagers)) {
    systemChildren.push({ key: '/connectors', label: '互联与联邦' });
  }
  if (normalizedRole === UserRole.ADMIN) {
    systemChildren.push({ key: '/users', label: '成员与权限' });
    systemChildren.push({ key: '/api-keys', label: 'API 密钥' });
  }
  if (systemChildren.length > 0) {
    items.push({
      key: 'domain-system',
      icon: <SettingOutlined />,
      label: '系统设置',
      children: systemChildren,
    });
  }

  return items;
}

export default function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const items = getMenuItems(user?.role);

  const selectedKey =
    location.pathname.startsWith('/sandbox-sessions')
      ? '/sandbox-sessions'
      : location.pathname.startsWith('/data-products') || location.pathname.startsWith('/data-resources')
        ? '/data-products'
        : location.pathname.startsWith('/contracts')
          ? '/contracts'
          : location.pathname.startsWith('/certificates') || location.pathname.startsWith('/mpc')
            ? '/identity/keys'
            : location.pathname.startsWith('/federation')
              ? '/connectors'
              : location.pathname;

  return (
    <Menu
      mode="inline"
      selectedKeys={[selectedKey]}
      defaultOpenKeys={['domain-data-contracts', 'domain-sandbox']}
      items={items}
      onClick={({ key }) => {
        if (key.startsWith('/')) navigate(key);
      }}
    />
  );
}
