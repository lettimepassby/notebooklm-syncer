import { useState } from 'react';
import { useAppStore } from '../store/appStore';
import { Plus, Trash2, Edit2, Check } from 'lucide-react';
import type { NotebookMapping, SyncMode, AdapterType } from '@shared/types/index';

export default function NotebookMappingPage() {
  const { folders, mappings, setMappings } = useAppStore();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({
    watchFolderId: '',
    notebookId: '',
    notebookTitle: '',
    adapterType: 'Mock' as AdapterType,
    syncMode: 'MirrorDocument' as SyncMode,
  });
  const [saving, setSaving] = useState(false);

  const startAdd = () => {
    setEditing('new');
    setForm({
      watchFolderId: folders[0]?.id ?? '',
      notebookId: '',
      notebookTitle: '',
      adapterType: 'Mock',
      syncMode: 'MirrorDocument',
    });
  };

  const saveMapping = async () => {
    if (!form.watchFolderId || !form.notebookId) return;
    setSaving(true);
    try {
      const result = await window.electronAPI.notebooks.setMapping(form);
      setMappings(
        mappings.some((m) => m.id === result.id)
          ? mappings.map((m) => (m.id === result.id ? result : m))
          : [...mappings, result]
      );
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  const folderName = (id: string) =>
    folders.find((f) => f.id === id)?.label ??
    folders.find((f) => f.id === id)?.path.split(/[\/\\]/).pop() ??
    id;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">笔记本映射</h1>
        <button
          onClick={startAdd}
          className="flex items-center gap-2 px-3 py-1.5 bg-accent-dim hover:bg-accent/30 text-accent rounded-md text-sm transition-colors"
        >
          <Plus size={14} /> 添加映射
        </button>
      </div>

      {editing && (
        <div className="bg-surface border border-border rounded-lg p-4 space-y-3">
          <h2 className="text-sm font-medium">{editing === 'new' ? '新建映射' : '编辑映射'}</h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-text-secondary">监控文件夹</label>
              <select
                value={form.watchFolderId}
                onChange={(e) => setForm((f) => ({ ...f, watchFolderId: e.target.value }))}
                className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>{folderName(f.id)}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-text-secondary">适配器</label>
              <select
                value={form.adapterType}
                onChange={(e) => setForm((f) => ({ ...f, adapterType: e.target.value as AdapterType }))}
                className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
              >
                {['Mock', 'GoogleDocsBridge'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-text-secondary">笔记本 ID</label>
              <input
                type="text" placeholder="notebook-id" value={form.notebookId}
                onChange={(e) => setForm((f) => ({ ...f, notebookId: e.target.value }))}
                className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-text-secondary">笔记本标题</label>
              <input
                type="text" placeholder="我的笔记本" value={form.notebookTitle}
                onChange={(e) => setForm((f) => ({ ...f, notebookTitle: e.target.value }))}
                className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-text-secondary">同步模式</label>
              <select
                value={form.syncMode}
                onChange={(e) => setForm((f) => ({ ...f, syncMode: e.target.value as SyncMode }))}
                className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
              >
                {['MirrorDocument', 'PerFileSource', 'Hybrid'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setEditing(null)} className="px-3 py-1.5 border border-border rounded text-sm hover:border-accent transition-colors">取消</button>
            <button
              onClick={saveMapping} disabled={saving}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-accent-dim text-accent rounded text-sm disabled:opacity-50 hover:bg-accent/30 transition-colors"
            >
              <Check size={12} /> {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      )}

      <div className="bg-surface border border-border rounded-lg overflow-hidden">
        {mappings.length === 0 && (
          <div className="px-4 py-12 text-center text-text-muted text-sm">暂无映射配置</div>
        )}
        <div className="divide-y divide-border">
          {mappings.map((m) => (
            <div key={m.id} className="px-4 py-3 flex items-start gap-4">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{m.notebookTitle || m.notebookId}</div>
                <div className="text-xs text-text-secondary mt-0.5">
                  文件夹：{folderName(m.watchFolderId)}
                  {' · '}{m.adapterType}{' · '}{m.syncMode}
                </div>
                {m.notebookId && (
                  <div className="text-xs font-mono text-text-muted mt-0.5">编号：{m.notebookId}</div>
                )}
              </div>
              <button
                onClick={() => {
                  setEditing(m.id);
                  setForm({
                    watchFolderId: m.watchFolderId,
                    notebookId: m.notebookId,
                    notebookTitle: m.notebookTitle,
                    adapterType: m.adapterType,
                    syncMode: m.syncMode,
                  });
                }}
                className="p-1.5 text-text-secondary hover:text-accent transition-colors"
              >
                <Edit2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
