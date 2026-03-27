import { useState } from 'react';
import { useAppStore } from '../store/appStore';
import { formatDistanceToNow } from 'date-fns';
import {
  CheckCircle2, XCircle, Clock, RefreshCw,
  Wifi, WifiOff, AlertTriangle, FolderOpen, Activity, Trash2,
} from 'lucide-react';
import clsx from 'clsx';
import type { SyncJob } from '@shared/types/index';

function StatusBadge({ status }: { status: SyncJob['status'] }) {
  const cfg: Record<string, { cls: string; label: string; icon: React.ReactNode }> = {
    success:   { cls: 'text-success bg-success/10',      label: '成功',   icon: <CheckCircle2 size={11} /> },
    failed:    { cls: 'text-danger bg-danger/10',        label: '失败',   icon: <XCircle size={11} /> },
    running:   { cls: 'text-accent bg-accent/10',        label: '运行中', icon: <RefreshCw size={11} className="animate-spin" /> },
    retrying:  { cls: 'text-warning bg-warning/10',      label: '重试中', icon: <RefreshCw size={11} /> },
    pending:   { cls: 'text-text-secondary bg-elevated', label: '等待中', icon: <Clock size={11} /> },
    cancelled: { cls: 'text-text-muted bg-elevated',     label: '已取消', icon: <XCircle size={11} /> },
  };
  const { cls, label, icon } = cfg[status] ?? cfg['pending'];
  return (
    <span className={clsx('inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-mono', cls)}>
      {icon}{label}
    </span>
  );
}

export default function Dashboard() {
  const { syncJobs, recentEvents, folders, globalPaused, setGlobalPaused, adapterHealth, settings, setSyncJobs } =
    useAppStore();
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);

  const latestByFile = new Map<string, SyncJob>();
  for (const job of syncJobs) {
    if (!latestByFile.has(job.filePath)) {
      latestByFile.set(job.filePath, job);
    }
  }

  const failed  = Array.from(latestByFile.values()).filter((j) => j.status === 'failed');
  const running = syncJobs.filter((j) => j.status === 'running' || j.status === 'retrying');
  const recent  = syncJobs.slice(0, 20);
  const activeAdapter = settings?.activeAdapterType ?? '未设置';
  const health = adapterHealth[activeAdapter] ?? 'unknown';

  const eventTypeLabel: Record<string, string> = {
    add: '新增',
    change: '变更',
    unlink: '删除',
    rename: '重命名',
  };

  const handlePauseResume = async () => {
    if (globalPaused) {
      await window.electronAPI.watch.resume();
      setGlobalPaused(false);
    } else {
      await window.electronAPI.watch.pause();
      setGlobalPaused(true);
    }
  };

  const handleRetryFailed = async () => {
    setRetryingFailed(true);
    try {
      await window.electronAPI.sync.retryFailed();
      const jobs = await window.electronAPI.sync.getJobs(50);
      setSyncJobs(jobs);
    } finally {
      setRetryingFailed(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    setDeletingJobId(jobId);
    try {
      await window.electronAPI.sync.delete(jobId);
      const jobs = await window.electronAPI.sync.getJobs(50);
      setSyncJobs(jobs);
    } finally {
      setDeletingJobId(null);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight">仪表盘</h1>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label: '文件夹', value: folders.length, icon: <FolderOpen size={16} className="text-accent" /> },
          { label: '进行中', value: running.length, icon: <Activity size={16} className="text-accent" /> },
          { label: '失败', value: failed.length, icon: <XCircle size={16} className="text-danger" /> },
          { label: '适配器', value: activeAdapter, icon: <CheckCircle2 size={16} className={health === 'healthy' ? 'text-success' : 'text-warning'} /> },
        ].map(({ label, value, icon }) => (
          <div key={label} className="bg-surface border border-border rounded-lg p-4">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-text-secondary uppercase tracking-wider">{label}</span>
              {icon}
            </div>
            <div
              className={clsx(
                'font-mono font-semibold truncate',
                typeof value === 'number' ? 'text-2xl' : 'text-sm pt-1'
              )}
              title={String(value)}
            >
              {value}
            </div>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="flex gap-3">
        <button
          onClick={handlePauseResume}
          className={clsx(
            'flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium border transition-colors',
            globalPaused
              ? 'border-success/40 text-success hover:bg-success/10'
              : 'border-warning/40 text-warning hover:bg-warning/10'
          )}
        >
          {globalPaused ? <><Wifi size={14} /> 恢复同步</> : <><WifiOff size={14} /> 暂停同步</>}
        </button>
        {failed.length > 0 && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-danger/10 border border-danger/20 text-danger text-sm">
            <AlertTriangle size={14} />
            {failed.length} 个同步失败，请查看日志
            <button
              onClick={handleRetryFailed}
              disabled={retryingFailed}
              className="ml-2 px-2 py-0.5 rounded border border-danger/40 hover:bg-danger/15 disabled:opacity-50"
            >
              {retryingFailed ? '重试中…' : '重试失败任务'}
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4">
        {/* Recent sync jobs */}
        <div className="bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-border text-sm font-medium">最近同步任务</div>
          <div className="divide-y divide-border max-h-72 overflow-y-auto">
            {recent.length === 0 && (
              <div className="px-4 py-8 text-center text-text-muted text-sm">暂无任务</div>
            )}
            {recent.map((job) => (
              <div key={job.id} className="px-4 py-2.5 flex items-center gap-3">
                <StatusBadge status={job.status} />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-mono truncate">{job.filePath.split(/[\/\\]/).pop()}</div>
                  <div className="text-xs text-text-muted">{eventTypeLabel[job.eventType] ?? job.eventType}</div>
                </div>
                <span className="text-xs text-text-muted whitespace-nowrap">
                  {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
                </span>
                {(job.status === 'failed' || job.status === 'cancelled' || job.status === 'success') && (
                  <button
                    onClick={() => handleDeleteJob(job.id)}
                    disabled={deletingJobId === job.id}
                    title="删除该同步任务"
                    className="p-1 rounded border border-border hover:border-danger/50 hover:text-danger transition-colors disabled:opacity-50"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Recent file events */}
        <div className="bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-border text-sm font-medium">最近文件事件</div>
          <div className="divide-y divide-border max-h-72 overflow-y-auto">
            {recentEvents.length === 0 && (
              <div className="px-4 py-8 text-center text-text-muted text-sm">暂无事件</div>
            )}
            {recentEvents.map((ev) => (
              <div key={ev.id} className="px-4 py-2.5 flex items-center gap-3">
                <span className={clsx('text-xs font-mono px-1.5 py-0.5 rounded', {
                  'text-success bg-success/10': ev.type === 'add',
                  'text-accent bg-accent/10':   ev.type === 'change',
                  'text-danger bg-danger/10':   ev.type === 'unlink',
                  'text-warning bg-warning/10': ev.type === 'rename',
                })}>{eventTypeLabel[ev.type] ?? ev.type}</span>
                <span className="flex-1 text-xs font-mono truncate">{ev.relativePath}</span>
                <span className="text-xs text-text-muted whitespace-nowrap">
                  {formatDistanceToNow(new Date(ev.detectedAt), { addSuffix: true })}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
