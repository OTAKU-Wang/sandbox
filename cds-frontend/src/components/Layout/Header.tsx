import { Layout, Dropdown, Avatar, Space, Typography } from 'antd';
import { UserOutlined, LogoutOutlined } from '@ant-design/icons';
import { useAuthStore } from '../../stores/authStore';
import { useLocation, useNavigate } from 'react-router-dom';

const { Text } = Typography;

const routeTitles: Array<{ prefix: string; title: string }> = [
  { prefix: '/data-products/create', title: '发布数据' },
  { prefix: '/data-products', title: '我的数据' },
  { prefix: '/data-resources', title: '我的数据' },
  { prefix: '/contracts/create', title: '新建合约' },
  { prefix: '/contracts', title: '合约' },
  { prefix: '/sandbox-sessions', title: '沙箱' },
  { prefix: '/dev-sandbox', title: '产品开发' },
  { prefix: '/output-control', title: '输出审批' },
  { prefix: '/audit', title: '审计与证明' },
  { prefix: '/catalog', title: '数据目录' },
  { prefix: '/monitoring', title: '节点与运行' },
  { prefix: '/identity/keys', title: '密钥与身份' },
  { prefix: '/certificates', title: '密钥与身份' },
  { prefix: '/connectors', title: '互联与联邦' },
  { prefix: '/federation', title: '互联与联邦' },
  { prefix: '/training', title: '模型训练' },
  { prefix: '/users', title: '成员与权限' },
  { prefix: '/api-keys', title: 'API 密钥' },
];

function getPageTitle(pathname: string): string {
  return routeTitles.find((item) => pathname.startsWith(item.prefix))?.title ?? '概览';
}

export default function AppHeader() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const title = getPageTitle(location.pathname);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <Layout.Header className="cds-header">
      <Text className="cds-page-title">{title}</Text>
      <div className="cds-header-actions">
        <Dropdown
          menu={{
            items: [
              { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: handleLogout },
            ],
          }}
        >
          <Space className="cds-user-menu">
            <Avatar icon={<UserOutlined />} size="small" />
            <Text>{user?.username || user?.email}</Text>
          </Space>
        </Dropdown>
      </div>
    </Layout.Header>
  );
}
