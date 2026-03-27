import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useAppStore } from '../store/appStore';

type GuideStep = {
  key: string;
  title: string;
  desc: string;
  done: boolean;
  actionText: string;
  to: string;
};

const syncModeGuide = [
  {
    mode: 'MirrorDocument',
    title: 'MirrorDocument（整本镜像）',
    desc: '适合单一资料库。目录变化会尽量同步到一个 Notebook，保持结构接近本地。',
  },
  {
    mode: 'PerFileSource',
    title: 'PerFileSource（逐文件来源）',
    desc: '每个文件作为独立来源上传，便于精确溯源和逐条管理。',
  },
  {
    mode: 'Hybrid',
    title: 'Hybrid（混合模式）',
    desc: '综合镜像和逐文件策略，适合文件数量较多且内容更新频繁的场景。',
  },
];

export default function SetupGuide() {
  const navigate = useNavigate();
  const { settings, folders, mappings, syncJobs } = useAppStore();
  const [hasDriveToken, setHasDriveToken] = useState(false);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.creds?.getMeta) return;
    api.creds
      .getMeta()
      .then((meta) => {
        const drive = meta.find((m) => m.adapterType === 'GoogleDocsBridge');
        setHasDriveToken(Boolean(drive?.hasToken));
      })
      .catch(() => {
        setHasDriveToken(false);
      });
  }, []);

  const steps = useMemo<GuideStep[]>(() => {
    return [
      {
        key: 'adapter',
        title: '选择同步适配器',
        desc: '建议使用 GoogleDocsBridge 作为主同步适配器。',
        done: settings?.activeAdapterType === 'GoogleDocsBridge',
        actionText: '去设置适配器',
        to: '/adapters',
      },
      {
        key: 'auth',
        title: '完成 Google Drive 授权',
        desc: '在适配器页完成 Google OAuth 授权并保存 Token。',
        done: hasDriveToken,
        actionText: '去完成登录',
        to: '/adapters',
      },
      {
        key: 'folder',
        title: '添加监控文件夹',
        desc: '选择需要自动同步的本地目录，可后续随时增删。',
        done: folders.length > 0,
        actionText: '去添加文件夹',
        to: '/folders',
      },
      {
        key: 'mapping',
        title: '配置 Notebook 映射',
        desc: '将本地文件夹关联到目标 Notebook，后续由网页自动化导入来源项。',
        done: mappings.length > 0,
        actionText: '去配置映射',
        to: '/mappings',
      },
      {
        key: 'verify',
        title: '观察首次同步结果',
        desc: '回到仪表盘检查任务状态与日志，确认链路可用。',
        done: syncJobs.length > 0,
        actionText: '查看仪表盘',
        to: '/',
      },
    ];
  }, [settings?.activeAdapterType, hasDriveToken, folders.length, mappings.length, syncJobs.length]);

  const completed = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      <div className="bg-surface border border-border rounded-lg p-5">
        <h1 className="text-xl font-semibold tracking-tight">配置引导</h1>
        <p className="text-sm text-text-secondary mt-2">
          按步骤完成配置即可开启自动同步。当前进度：{completed}/{steps.length}
        </p>
      </div>

      <div className="space-y-3">
        {steps.map((step, idx) => (
          <div key={step.key} className="bg-surface border border-border rounded-lg p-4 flex items-center gap-4">
            <div
              className={clsx(
                'w-7 h-7 rounded-full flex items-center justify-center text-xs font-mono',
                step.done ? 'bg-success/20 text-success' : 'bg-elevated text-text-secondary'
              )}
            >
              {idx + 1}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium">{step.title}</h2>
                <span className={clsx('text-xs px-1.5 py-0.5 rounded', step.done ? 'bg-success/10 text-success' : 'bg-elevated text-text-secondary')}>
                  {step.done ? '已完成' : '待完成'}
                </span>
              </div>
              <p className="text-xs text-text-secondary mt-1">{step.desc}</p>
            </div>
            {!step.done && (
              <button
                onClick={() => navigate(step.to)}
                className="px-3 py-1.5 border border-border rounded text-xs hover:border-accent transition-colors"
              >
                {step.actionText}
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="bg-surface border border-border rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-medium">同步模式讲解</h2>
        <div className="space-y-2">
          {syncModeGuide.map((item) => (
            <div key={item.mode} className="border border-border rounded-md p-3">
              <div className="text-sm font-medium">{item.title}</div>
              <div className="text-xs text-text-secondary mt-1">{item.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
