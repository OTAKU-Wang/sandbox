import { useEffect, useState } from 'react';
import { Table, Typography, Space, Button, Select, Popconfirm, message, Modal, Form, Segmented } from 'antd';
import { PlusOutlined, PauseCircleOutlined, PlayCircleOutlined, PoweroffOutlined } from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { sandboxApi } from '../../services/sandboxApi';
import { catalogApi } from '../../services/catalogApi';
import { contractApi } from '../../services/contractApi';
import type { SandboxSession } from '../../types/models';
import { useAuthStore } from '../../stores/authStore';
import { hasAnyRole, ROLE_GROUPS } from '../../utils/roles';
import type { ColumnsType } from 'antd/es/table';

const { Title, Text } = Typography;

const STATUS_STYLE: Record<string, { label: string; dot: string }> = {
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

export default function SessionList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canCreateSession = hasAnyRole(user?.role, ROLE_GROUPS.sandboxUsers);
  const [form] = Form.useForm();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string | undefined>();
  const [createOpen, setCreateOpen] = useState(false);

  const requestedCreate = searchParams.get('create') === '1';
  const requestedProductId = searchParams.get('product_id');
  const requestedContractId = searchParams.get('contract_id');

  const { data, isLoading } = useQuery({
    queryKey: ['sandbox-sessions', page, statusFilter],
    queryFn: () => sandboxApi.list({ page, page_size: 20, status: statusFilter }),
  });

  const { data: catalog, isLoading: catalogLoading } = useQuery({
    queryKey: ['sandbox-catalog-products'],
    queryFn: () => catalogApi.search({ page: 1, page_size: 100 }),
    enabled: canCreateSession && createOpen,
  });

  const { data: contracts, isLoading: contractsLoading } = useQuery({
    queryKey: ['sandbox-active-contracts'],
    queryFn: () => contractApi.list({ page: 1, page_size: 100, status: 'active' }),
    enabled: canCreateSession && createOpen,
  });

  useEffect(() => {
    if (requestedCreate && canCreateSession) {
      setCreateOpen(true);
      form.setFieldsValue({
        ...(requestedProductId ? { data_product_id: requestedProductId } : {}),
        ...(requestedContractId ? { contract_id: requestedContractId } : {}),
      });
    }
  }, [requestedCreate, requestedProductId, requestedContractId, canCreateSession, form]);

  const pauseMutation = useMutation({
    mutationFn: (id: string) => sandboxApi.pause(id),
    onSuccess: () => {
      message.success('已冻结');
      queryClient.invalidateQueries({ queryKey: ['sandbox-sessions'] });
    },
    onError: () => message.error('冻结失败'),
  });

  const resumeMutation = useMutation({
    mutationFn: (id: string) => sandboxApi.resume(id),
    onSuccess: () => {
      message.success('已恢复');
      queryClient.invalidateQueries({ queryKey: ['sandbox-sessions'] });
    },
    onError: () => message.error('恢复失败'),
  });

  const terminateMutation = useMutation({
    mutationFn: (id: string) => sandboxApi.terminate(id),
    onSuccess: () => {
      message.success('已销毁');
      queryClient.invalidateQueries({ queryKey: ['sandbox-sessions'] });
    },
    onError: () => message.error('销毁失败'),
  });

  const createMutation = useMutation({
    mutationFn: (values: {
      data_product_id: string;
      sandbox_level: string;
      contract_id?: string;
    }) =>
      sandboxApi.create({
        data_product_id: values.data_product_id,
        sandbox_level: values.sandbox_level,
        contract_id: values.contract_id || null,
      }),
    onSuccess: (session) => {
      setCreateOpen(false);
      setSearchParams({}, { replace: true });
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['sandbox-sessions'] });
      navigate(`/sandbox-sessions/${session.id}`);
    },
    onError: () => message.error('启动沙箱失败'),
  });

  const columns: ColumnsType<SandboxSession> = [
    {
      title: '实例',
      dataIndex: 'id',
      key: 'id',
      render: (id: string) => (
        <Button type="link" style={{ padding: 0, fontWeight: 500 }} onClick={() => navigate(`/sandbox-sessions/${id}`)}>
          {id.slice(0, 8)}
        </Button>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (status: string) => {
        const meta = STATUS_STYLE[status] ?? { label: status, dot: '#6e6e73' };
        return (
          <span className="cds-status-pill">
            <span className="cds-status-dot" style={{ background: meta.dot }} />
            {meta.label}
          </span>
        );
      },
    },
    {
      title: '隔离模式',
      dataIndex: 'sandbox_level',
      key: 'sandbox_level',
      render: (level: string) => {
        const label = level === 'l2c' ? '机密隔离' : '标准隔离';
        return <Text type="secondary">{label}</Text>;
      },
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      key: 'created_at',
      render: (v: string) => <Text type="secondary">{new Date(v).toLocaleString()}</Text>,
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, record) => {
        const isLive = record.status === 'running' || record.status === 'ready';
        const isPaused = record.status === 'suspended';
        const isTerminal = ['completed', 'terminated', 'failed', 'revoked'].includes(record.status);
        return (
          <Space size={4}>
            {isLive && (
              <Button
                type="text"
                size="small"
                icon={<PauseCircleOutlined />}
                loading={pauseMutation.isPending && pauseMutation.variables === record.id}
                onClick={() => pauseMutation.mutate(record.id)}
              >
                冻结
              </Button>
            )}
            {isPaused && (
              <Button
                type="text"
                size="small"
                icon={<PlayCircleOutlined />}
                loading={resumeMutation.isPending && resumeMutation.variables === record.id}
                onClick={() => resumeMutation.mutate(record.id)}
              >
                恢复
              </Button>
            )}
            {!isTerminal && (
              <Popconfirm title="销毁并擦除密钥？" onConfirm={() => terminateMutation.mutate(record.id)}>
                <Button type="text" danger size="small" icon={<PoweroffOutlined />}>
                  销毁
                </Button>
              </Popconfirm>
            )}
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <div className="cds-page-toolbar">
        <Title level={4} style={{ margin: 0, fontWeight: 600 }}>
          沙箱
        </Title>
        <Space size={10}>
          <Segmented
            value={statusFilter ?? 'all'}
            onChange={(v) => {
              setStatusFilter(v === 'all' ? undefined : String(v));
              setPage(1);
            }}
            options={[
              { label: '全部', value: 'all' },
              { label: '运行中', value: 'running' },
              { label: '已冻结', value: 'suspended' },
              { label: '已销毁', value: 'terminated' },
            ]}
          />
          {canCreateSession && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建沙箱
            </Button>
          )}
        </Space>
      </div>

      <Table
        rowKey="id"
        loading={isLoading}
        columns={columns}
        dataSource={data?.items ?? []}
        pagination={{
          current: page,
          pageSize: 20,
          total: data?.total ?? 0,
          onChange: setPage,
          showSizeChanger: false,
        }}
      />

      <Modal
        title="新建沙箱"
        open={createOpen}
        onCancel={() => {
          setCreateOpen(false);
          setSearchParams({}, { replace: true });
        }}
        onOk={() => form.submit()}
        okText="启动"
        cancelText="取消"
        confirmLoading={createMutation.isPending}
        width={440}
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ sandbox_level: 'gvisor' }}
          onFinish={(vals) => createMutation.mutate(vals)}
          style={{ marginTop: 16 }}
        >
          <Form.Item name="data_product_id" label="数据产品" rules={[{ required: true, message: '请选择数据产品' }]}>
            <Select
              showSearch
              placeholder="选择数据产品"
              loading={catalogLoading}
              options={(catalog?.items ?? []).map((p) => ({ label: p.name, value: p.id }))}
            />
          </Form.Item>

          <Form.Item name="contract_id" label="关联合约">
            <Select
              allowClear
              placeholder="选择生效合约"
              loading={contractsLoading}
              options={(contracts?.items ?? []).map((c) => ({
                label: c.title,
                value: c.id,
              }))}
            />
          </Form.Item>

          <Form.Item name="sandbox_level" label="隔离模式">
            <Segmented
              block
              options={[
                { label: '标准隔离', value: 'gvisor' },
                { label: '机密隔离', value: 'l2c' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
