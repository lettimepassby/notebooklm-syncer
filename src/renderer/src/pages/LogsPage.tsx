import { useState } from 'react';
import { useAppStore } from '../store/appStore';
import { Search, Trash2 } from 'lucide-react';
import type { LogLevel } from '@shared/types/index';
import clsx from 'clsx';
import { formatDistanceToNow } from 'date-fns';

const LEVELS: (LogLevel | 'all')[] = ['all', 'info', 'warning', 'error', 'fatal'];

const levelLabel: Record<LogLevel | 'all', string> = {
  all: '全部',
  info: '信息',
  warning: '警告',
  error: '错误',
  fatal: '致命',
};

const levelCls: Record<LogLevel, string> = {
  info:    'text-text-secondary',
  warning: 'text-warning',
  error:   'text-danger',
  fatal:   'text-danger',
};

export default function LogsPage() {
  const { logs, clearLogs } = useAppStore();
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState<LogLevel | 'all'>('all');

  const filtered = logs.filter((log) => {
    if (level !== 'all' && log.level !== level) return false;
    if (search && !log.message.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const handleClear = async () => {
    await window.electronAPI.logs.clear();
    clearLogs();
  };

  const handleExport = () => {
    const lines = filtered.map(
      (l) =>
        `[${new Date(l.createdAt).toISOString()}] [${l.level.toUpperCase()}]${
          l.context ? ` [${l.context}]` : ''
        } ${l.message}${l.stack ? '\n' + l.stack : ''}`
    );
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nlm-syncer-logs-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">日志</h1>
        <div className="flex gap-2">
          <button
            onClick={handleExport}
            className="px-3 py-1.5 border border-border rounded text-xs hover:border-accent transition-colors"
          >
            导出
          </button>
          <button
            onClick={handleClear}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-danger/30 text-danger rounded text-xs hover:bg-danger/10 transition-colors"
          >
            <Trash2 size={12} /> 清空
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex gap-3 items-center">
        <div className="relative flex-1 max-w-xs">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            placeholder="搜索日志内容…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 bg-elevated border border-border rounded text-sm focus:outline-none focus:border-accent"
          />
        </div>
        <div className="flex gap-1">
          {LEVELS.map((l) => (
            <button
              key={l}
              onClick={() => setLevel(l)}
              className={clsx(
                'px-2.5 py-1 rounded text-xs font-mono capitalize transition-colors',
                level === l
                  ? 'bg-accent text-base'
                  : 'text-text-secondary hover:text-text-primary'
              )}
            >
              {levelLabel[l]}
            </button>
          ))}
        </div>
        <span className="text-xs text-text-muted">共 {filtered.length} 条</span>
      </div>

      {/* Log table */}
      <div className="bg-surface border border-border rounded-lg overflow-hidden">
        <div className="max-h-[calc(100vh-280px)] overflow-y-auto font-mono text-xs">
          {filtered.length === 0 && (
            <div className="px-4 py-12 text-center text-text-muted">暂无日志</div>
          )}
          {filtered.map((log) => (
            <div
              key={log.id}
              className={clsx(
                'px-4 py-2 border-b border-border/50 flex gap-3 hover:bg-elevated transition-colors',
                log.level === 'fatal' && 'bg-danger/5'
              )}
            >
              <span className="text-text-muted whitespace-nowrap">
                {new Date(log.createdAt).toISOString().slice(11, 23)}
              </span>
              <span
                className={clsx(
                  'uppercase w-14 shrink-0 font-semibold',
                  levelCls[log.level]
                )}
              >
                {levelLabel[log.level]}
              </span>
              {log.context && (
                <span className="text-accent shrink-0">[{log.context}]</span>
              )}
              <span className="text-text-primary break-all">{log.message}</span>
              {log.stack && (
                <details className="mt-1 w-full">
                  <summary className="cursor-pointer text-text-muted">堆栈信息</summary>
                  <pre className="text-text-muted mt-1 whitespace-pre-wrap">{log.stack}</pre>
                </details>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
