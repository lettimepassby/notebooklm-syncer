import { useState } from 'react';
import { useAppStore } from '../store/appStore';
import { Plus, Trash2, RefreshCw, FolderOpen, Power, PowerOff } from 'lucide-react';
import type { WatchFolder, SyncMode } from '@shared/types/index';

const SYNC_MODES: SyncMode[] = ['MirrorDocument', 'PerFileSource', 'Hybrid'];
const SYNC_MODE_LABEL: Record<SyncMode, string> = {
  MirrorDocument: '整本镜像',
  PerFileSource: '逐文件来源',
  Hybrid: '混合模式',
};

const SYNC_MODE_DESC: Record<SyncMode, string> = {
  MirrorDocument: '将目录内容尽量映射到同一个 Notebook，适合统一知识库场景。',
  PerFileSource: '每个文件作为独立来源上传，便于追溯和精细管理。',
  Hybrid: '结合镜像与逐文件优势，适合规模较大且更新频繁的目录。',
};

function FolderRow({ folder, onRemove, onToggle, onFullSync }: {
  folder: WatchFolder;
  onRemove: () => void;
  onToggle: () => void;
  onFullSync: () => void;
}) {
  return (
    <div className="px-4 py-3 flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <FolderOpen size={14} className={folder.enabled ? 'text-accent' : 'text-text-muted'} />
          <span className="text-sm font-mono truncate">{folder.path}</span>
          {folder.label && <span className="text-xs text-text-muted">({folder.label})</span>}
        </div>
        <div className="flex items-center gap-3 mt-0.5 text-xs text-text-secondary">
          <span>{SYNC_MODE_LABEL[folder.syncMode]}</span>
          <span>·</span>
          <span>{folder.debounceMs / 1000} 秒防抖</span>
          <span>·</span>
          <span className={folder.enabled ? 'text-success' : 'text-text-muted'}>
            {folder.enabled ? '启用中' : '已禁用'}
          </span>
        </div>
      </div>
      <button onClick={onFullSync} title="全量同步" className="p-1.5 text-text-secondary hover:text-accent transition-colors">
        <RefreshCw size={14} />
      </button>
      <button onClick={onToggle} title={folder.enabled ? '禁用' : '启用'} className="p-1.5 text-text-secondary hover:text-warning transition-colors">
        {folder.enabled ? <Power size={14} /> : <PowerOff size={14} />}
      </button>
      <button onClick={onRemove} title="删除" className="p-1.5 text-text-secondary hover:text-danger transition-colors">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

export default function WatchFolders() {
  const { folders, upsertFolder, removeFolder: removeFolderStore, settings } = useAppStore();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ path: '', label: '', syncMode: 'MirrorDocument' as SyncMode, debounceMs: 5000 });
  const [busy, setBusy] = useState(false);

  const pickFolder = async () => {
    const picked = await window.electronAPI.folders.pickDialog();
    if (picked) setForm((f) => ({ ...f, path: picked }));
  };

  const addFolder = async () => {
    if (!form.path) return;
    setBusy(true);
    try {
      const folder = await window.electronAPI.folders.add({
        path: form.path,
        label: form.label || undefined,
        syncMode: form.syncMode,
        enabled: true,
        ignorePatterns: settings?.defaultIgnorePatterns ?? [],
        debounceMs: form.debounceMs,
      });
      upsertFolder(folder);
      setAdding(false);
      setForm({ path: '', label: '', syncMode: 'MirrorDocument', debounceMs: 5000 });
    } finally {
      setBusy(false);
    }
  };

  const removeFolder = async (id: string) => {
    await window.electronAPI.folders.remove(id);
    removeFolderStore(id);
  };

  const toggleFolder = async (folder: WatchFolder) => {
    const updated = await window.electronAPI.folders.update(folder.id, { enabled: !folder.enabled });
    if (updated) upsertFolder(updated);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">监控文件夹</h1>
        <button
          onClick={() => setAdding(true)}
          className="flex items-center gap-2 px-3 py-1.5 bg-accent-dim hover:bg-accent/30 text-accent rounded-md text-sm transition-colors"
        >
          <Plus size={14} /> 添加文件夹
        </button>
      </div>

      {adding && (
        <div className="bg-surface border border-border rounded-lg p-4 space-y-3">
          <h2 className="text-sm font-medium">添加监控文件夹</h2>
          <div className="flex gap-2">
            <input
              type="text" placeholder="文件夹路径" value={form.path}
              onChange={(e) => setForm((f) => ({ ...f, path: e.target.value }))}
              className="flex-1 bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
            />
            <button onClick={pickFolder} className="px-3 py-1.5 border border-border rounded text-sm hover:border-accent transition-colors">
              浏览
            </button>
          </div>
          <input
            type="text" placeholder="标签（可选）" value={form.label}
            onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
            className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
          />
          <div className="flex gap-3 items-center">
            <select
              value={form.syncMode}
              onChange={(e) => setForm((f) => ({ ...f, syncMode: e.target.value as SyncMode }))}
              className="bg-elevated border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
            >
              {SYNC_MODES.map((m) => <option key={m} value={m}>{SYNC_MODE_LABEL[m]}</option>)}
            </select>
            <label className="text-xs text-text-secondary">防抖（毫秒）</label>
            <input
              type="number" value={form.debounceMs}
              onChange={(e) => setForm((f) => ({ ...f, debounceMs: +e.target.value }))}
              className="w-24 bg-elevated border border-border rounded px-2 py-1.5 text-sm focus:outline-none focus:border-accent"
            />
          </div>
          <div className="text-xs text-text-secondary bg-elevated border border-border rounded px-3 py-2">
            {SYNC_MODE_DESC[form.syncMode]}
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAdding(false)} className="px-3 py-1.5 border border-border rounded text-sm hover:border-accent transition-colors">取消</button>
            <button
              onClick={addFolder} disabled={busy || !form.path}
              className="px-3 py-1.5 bg-accent-dim text-accent rounded text-sm disabled:opacity-50 hover:bg-accent/30 transition-colors"
            >
              {busy ? '添加中…' : '添加'}
            </button>
          </div>
        </div>
      )}

      <div className="bg-surface border border-border rounded-lg overflow-hidden">
        {folders.length === 0 && (
          <div className="px-4 py-12 text-center text-text-muted text-sm">暂无已添加的文件夹</div>
        )}
        <div className="divide-y divide-border">
          {folders.map((folder) => (
            <FolderRow
              key={folder.id}
              folder={folder}
              onRemove={() => removeFolder(folder.id)}
              onToggle={() => toggleFolder(folder)}
              onFullSync={() => window.electronAPI.sync.triggerFull(folder.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
