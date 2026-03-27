import { useState } from 'react';
import { useAppStore } from '../store/appStore';
import { ShieldCheck, RefreshCw, Trash2 } from 'lucide-react';
import type { AdapterType } from '@shared/types/index';
import clsx from 'clsx';

type SafeAPI = NonNullable<typeof window.electronAPI>;

const healthLabel: Record<string, string> = {
  healthy: '健康',
  degraded: '降级',
  unavailable: '不可用',
  unknown: '未知',
};

function HealthDot({ health }: { health: string }) {
  return (
    <span
      className={clsx('w-2 h-2 rounded-full inline-block', {
        'bg-success':    health === 'healthy',
        'bg-warning':    health === 'degraded',
        'bg-danger':     health === 'unavailable',
        'bg-text-muted': health === 'unknown',
      })}
    />
  );
}

export default function AdapterSettings() {
  const { adapterTypes, adapterHealth, settings, setSettings, setAdapterHealth, setAdapterTypes } = useAppStore();
  const [driveToken, setDriveToken] = useState('');
  const [driveFolderId, setDriveFolderId] = useState('');
  const [driveClientId, setDriveClientId] = useState('');
  const [driveClientSecret, setDriveClientSecret] = useState('');
  const [driveSaving, setDriveSaving] = useState(false);
  const [oauthing, setOauthing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [pkgName, setPkgName] = useState('');
  const [exportName, setExportName] = useState('');
  const [msg, setMsg] = useState('');

  const activeAdapter = settings?.activeAdapterType ?? 'Mock';
  const allAdapters: AdapterType[] = adapterTypes.length
    ? adapterTypes
    : ['Mock', 'GoogleDocsBridge'];

  const setActive = async (type: AdapterType) => {
    const api = getSafeApi();
    await api.adapters.setActive(type);
    if (settings) setSettings({ ...settings, activeAdapterType: type });
  };

  const getSafeApi = (): SafeAPI => {
    const api = window.electronAPI;
    if (!api?.creds || !api?.adapters) {
      throw new Error('Electron API 未就绪，请重启应用后重试（若为开发模式请先执行 npm run build:main）。');
    }
    return api;
  };

  const saveDriveConfig = async () => {
    if (!driveToken.trim() && !driveClientId.trim() && !driveClientSecret.trim() && !driveFolderId.trim()) {
      setMsg('请填写至少一项 Google Drive 配置。');
      return;
    }
    setDriveSaving(true);
    try {
      const api = getSafeApi();
      if (driveToken.trim()) {
        const normalizedToken = driveToken.trim().replace(/^Bearer\s+/i, '');
        await api.creds.set('GoogleDocsBridge', 'token', normalizedToken);
      }
      if (driveClientId.trim()) {
        await api.creds.set('GoogleDocsBridge', 'driveClientId', driveClientId.trim());
      }
      if (driveClientSecret.trim()) {
        await api.creds.set('GoogleDocsBridge', 'driveClientSecret', driveClientSecret.trim());
      }
      if (driveFolderId.trim()) {
        await api.creds.set('GoogleDocsBridge', 'driveFolderId', driveFolderId.trim());
      } else {
        await api.creds.delete('GoogleDocsBridge', 'driveFolderId');
      }

      await api.adapters.setActive('GoogleDocsBridge');
      if (settings) setSettings({ ...settings, activeAdapterType: 'GoogleDocsBridge' });

      const health = await api.adapters.healthCheck();
      setAdapterHealth(health);
      const state = health['GoogleDocsBridge'] ?? 'unknown';
      setMsg(`Google Drive 配置已保存并启用，连接状态：${healthLabel[state] ?? '未知'}。`);
      setDriveToken('');
      setDriveClientSecret('');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setMsg(`Google Drive 配置失败：${reason}`);
    } finally {
      setDriveSaving(false);
    }
  };

  const clearDriveConfig = async () => {
    setDriveSaving(true);
    try {
      const api = getSafeApi();
      await api.creds.delete('GoogleDocsBridge', 'token');
      await api.creds.delete('GoogleDocsBridge', 'driveFolderId');
      await api.creds.delete('GoogleDocsBridge', 'refreshToken');
      await api.creds.delete('GoogleDocsBridge', 'tokenExpiryAt');
      await api.creds.delete('GoogleDocsBridge', 'driveClientId');
      await api.creds.delete('GoogleDocsBridge', 'driveClientSecret');
      const health = await api.adapters.healthCheck();
      setAdapterHealth(health);
      setMsg('Google Drive OAuth 与上传配置已清除。');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setMsg(`清除失败：${reason}`);
    } finally {
      setDriveSaving(false);
    }
  };

  const loginGoogleDrive = async () => {
    if (!driveClientId.trim() || !driveClientSecret.trim()) {
      setMsg('请先填写 Google OAuth Client ID 与 Client Secret。');
      return;
    }
    setOauthing(true);
    try {
      const api = getSafeApi();
      await api.creds.set('GoogleDocsBridge', 'driveClientId', driveClientId.trim());
      await api.creds.set('GoogleDocsBridge', 'driveClientSecret', driveClientSecret.trim());
      const result = await api.creds.loginGoogleDrive();

      await api.adapters.setActive('GoogleDocsBridge');
      if (settings) setSettings({ ...settings, activeAdapterType: 'GoogleDocsBridge' });

      const health = await api.adapters.healthCheck();
      setAdapterHealth(health);

      const expiryText = result.expiresAt
        ? `，过期时间：${new Date(result.expiresAt).toLocaleString()}`
        : '';
      const userText = result.email ? `（${result.email}）` : '';
      setMsg(`Google OAuth 授权成功${userText}${expiryText}。`);
      setDriveClientSecret('');
      setDriveToken('');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setMsg(`Google OAuth 登录失败：${reason}`);
    } finally {
      setOauthing(false);
    }
  };

  const runHealthCheck = async () => {
    setChecking(true);
    try {
      const api = getSafeApi();
      const result = await api.adapters.healthCheck();
      setAdapterHealth(result);
      const target = activeAdapter;
      const state = result[target] ?? 'unknown';
      setMsg(`已完成健康检查，${target} 状态：${healthLabel[state] ?? '未知'}。`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setMsg(`健康检查失败：${reason}`);
    } finally {
      setChecking(false);
    }
  };

  const installAdapter = async () => {
    if (!pkgName.trim()) return;
    setInstalling(true);
    setMsg('');
    try {
      const api = getSafeApi();
      const result = await api.adapters.install(
        pkgName.trim(),
        exportName.trim() || undefined
      );
      setAdapterTypes(result.all);
      const health = await api.adapters.healthCheck();
      setAdapterHealth(health);
      setMsg(`适配器安装并引入成功：${result.type}`);
      setPkgName('');
      setExportName('');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setMsg(`安装失败：${reason}`);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight">适配器设置</h1>

      {/* Adapter selector */}
      <div className="bg-surface border border-border rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">当前适配器</h2>
          <button
            onClick={runHealthCheck}
            disabled={checking}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-border rounded text-xs hover:border-accent transition-colors disabled:opacity-50"
          >
            <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />
            健康检查
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {allAdapters.map((type) => (
            <button
              key={type}
              onClick={() => setActive(type)}
              className={clsx(
                'flex flex-col items-start p-3 rounded-lg border text-left transition-colors',
                activeAdapter === type
                  ? 'border-accent bg-accent/5 text-text-primary'
                  : 'border-border hover:border-border/80 text-text-secondary'
              )}
            >
              <div className="flex items-center gap-2 mb-1">
                <HealthDot health={adapterHealth[type] ?? 'unknown'} />
                <span className="text-xs font-mono font-medium">{type}</span>
                {activeAdapter === type && (
                  <span className="ml-auto text-xs text-accent">已启用</span>
                )}
              </div>
              <span className="text-xs text-text-muted capitalize">
                {healthLabel[adapterHealth[type] ?? 'unknown'] ?? '未知'}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Cookie Auth */}
      <div className="bg-surface border border-border rounded-lg p-4 space-y-3">
        <h2 className="text-sm font-medium flex items-center gap-2">
          <ShieldCheck size={14} className="text-accent" />
          Google Drive API 直传
        </h2>
        <p className="text-xs text-text-secondary">
          支持两种方式：推荐使用 OAuth 授权弹窗自动保存并自动刷新 token；也可手动填写 Access Token。
          目标文件夹 ID 可选（不填则写入我的云端硬盘根目录）。
        </p>
        <div className="grid grid-cols-2 gap-3">
          <input
            type="text"
            placeholder="Google OAuth Client ID"
            value={driveClientId}
            onChange={(e) => setDriveClientId(e.target.value)}
            className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
          />
          <input
            type="password"
            placeholder="Google OAuth Client Secret"
            value={driveClientSecret}
            onChange={(e) => setDriveClientSecret(e.target.value)}
            className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
          />
        </div>
        <button
          onClick={loginGoogleDrive}
          disabled={oauthing || !driveClientId.trim() || !driveClientSecret.trim()}
          className="px-3 py-1.5 border border-accent/40 text-accent rounded text-sm disabled:opacity-50 hover:bg-accent/10 transition-colors"
        >
          {oauthing ? '授权中…' : '打开 Google OAuth 授权'}
        </button>
        <textarea
          rows={3}
          placeholder="粘贴 Google OAuth Access Token（可带或不带 Bearer 前缀）…"
          value={driveToken}
          onChange={(e) => setDriveToken(e.target.value)}
          className="w-full bg-elevated border border-border rounded px-3 py-2 text-xs font-mono focus:outline-none focus:border-accent resize-none"
        />
        <input
          type="text"
          placeholder="目标文件夹 ID（可选）"
          value={driveFolderId}
          onChange={(e) => setDriveFolderId(e.target.value)}
          className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
        />
        <div className="flex gap-2">
          <button
            onClick={saveDriveConfig}
            disabled={driveSaving}
            className="px-3 py-1.5 bg-accent-dim text-accent rounded text-sm disabled:opacity-50 hover:bg-accent/30 transition-colors"
          >
            {driveSaving ? '保存中…' : '保存配置并启用直传'}
          </button>
          <button
            onClick={clearDriveConfig}
            disabled={driveSaving}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-danger/30 text-danger rounded text-sm hover:bg-danger/10 transition-colors disabled:opacity-50"
          >
            <Trash2 size={12} /> 清空凭据
          </button>
        </div>
      </div>

      {msg && <p className="text-xs text-success">{msg}</p>}

      {/* Adapter auto install */}
      <div className="bg-surface border border-border rounded-lg p-4 space-y-3">
        <h2 className="text-sm font-medium">扩展适配器（高级，可选）</h2>
        <p className="text-xs text-text-secondary">
          内置适配器（Mock/GoogleDocsBridge）已可直接使用。仅在你要引入第三方扩展适配器时，才需要填写 npm 包名。
        </p>
        <div className="grid grid-cols-2 gap-3">
          <input
            type="text"
            placeholder="例如：@acme/notebooklm-adapter"
            value={pkgName}
            onChange={(e) => setPkgName(e.target.value)}
            className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
          />
          <input
            type="text"
            placeholder="导出名（可选，例如 Adapter）"
            value={exportName}
            onChange={(e) => setExportName(e.target.value)}
            className="w-full bg-elevated border border-border rounded px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-accent"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={installAdapter}
            disabled={installing || !pkgName.trim()}
            className="px-3 py-1.5 bg-accent-dim text-accent rounded text-sm disabled:opacity-50 hover:bg-accent/30 transition-colors"
          >
            {installing ? '安装中…' : '安装并引入'}
          </button>
          <span className="text-xs text-text-muted">
            仅开发模式可用；生产打包模式不支持运行时安装。
          </span>
        </div>
      </div>

      {/* Health status */}
      {Object.keys(adapterHealth).length > 0 && (
        <div className="bg-surface border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-border text-sm font-medium">健康状态</div>
          <div className="divide-y divide-border">
            {Object.entries(adapterHealth).map(([type, health]) => (
              <div key={type} className="px-4 py-3 flex items-center gap-3">
                <HealthDot health={health} />
                <span className="text-sm font-mono">{type}</span>
                <span className="ml-auto text-xs text-text-secondary">{healthLabel[health] ?? health}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
