import { useEffect, useMemo, useState } from 'react';
import { Routes, Route, NavLink, useNavigate } from 'react-router-dom';
import { useAppInit } from './hooks/useAppInit';
import { useAppStore } from './store/appStore';
import Dashboard from './pages/Dashboard';
import WatchFolders from './pages/WatchFolders';
import NotebookMapping from './pages/NotebookMapping';
import AdapterSettings from './pages/AdapterSettings';
import LogsPage from './pages/LogsPage';
import SetupGuide from './pages/SetupGuide';
import {
  LayoutDashboard, FolderOpen, BookOpen,
  Settings, ScrollText, Wifi, WifiOff, Compass,
} from 'lucide-react';
import clsx from 'clsx';

const navItems = [
  { to: '/setup', icon: Compass, label: '配置引导' },
  { to: '/', icon: LayoutDashboard, label: '仪表盘' },
  { to: '/folders', icon: FolderOpen, label: '监控文件夹' },
  { to: '/mappings', icon: BookOpen, label: '笔记本映射' },
  { to: '/adapters', icon: Settings, label: '适配器' },
  { to: '/logs', icon: ScrollText, label: '日志' },
];

const GUIDE_POPUP_SEEN_KEY = 'nlm.setup.guide.popup.seen.v1';

export default function App() {
  const navigate = useNavigate();
  useAppInit();
  const { globalPaused, syncJobs, settings, folders, mappings } = useAppStore();
  const [showGuidePopup, setShowGuidePopup] = useState(false);
  const failedCount = syncJobs.filter((j) => j.status === 'failed').length;

  const keyStepsIncomplete = useMemo(() => {
    const adapterReady = settings?.activeAdapterType === 'GoogleDocsBridge';
    const folderReady = folders.length > 0;
    const mappingReady = mappings.length > 0;
    return !(adapterReady && folderReady && mappingReady);
  }, [settings?.activeAdapterType, folders.length, mappings.length]);

  useEffect(() => {
    if (!settings) return;
    const seen = localStorage.getItem(GUIDE_POPUP_SEEN_KEY) === '1';
    if (!seen && keyStepsIncomplete) {
      setShowGuidePopup(true);
    }
  }, [settings, keyStepsIncomplete]);

  const dismissGuidePopup = () => {
    localStorage.setItem(GUIDE_POPUP_SEEN_KEY, '1');
    setShowGuidePopup(false);
  };

  const goToGuide = () => {
    localStorage.setItem(GUIDE_POPUP_SEEN_KEY, '1');
    setShowGuidePopup(false);
    navigate('/setup');
  };

  return (
    <div className="relative flex h-screen bg-base text-text-primary overflow-hidden">
      {/* Sidebar */}
      <nav className="w-52 flex-shrink-0 flex flex-col bg-surface border-r border-border">
        {/* Title bar drag region */}
        <div className="drag-region h-8 bg-surface" />

        {/* Logo */}
        <div className="px-4 pb-4 no-drag">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded bg-accent-dim flex items-center justify-center text-xs font-mono font-bold text-accent">
              N
            </div>
            <span className="font-semibold text-sm tracking-tight">NLM Syncer</span>
          </div>
        </div>

        {/* Nav links */}
        <ul className="flex-1 px-2 space-y-0.5 no-drag">
          {navItems.map(({ to, icon: Icon, label }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors',
                    isActive
                      ? 'bg-hover text-text-primary'
                      : 'text-text-secondary hover:text-text-primary hover:bg-hover'
                  )
                }
              >
                <Icon size={15} />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>

        {/* Status bar */}
        <div className="no-drag p-3 border-t border-border space-y-1">
          <div className="flex items-center gap-2 text-xs">
            {globalPaused ? (
              <><WifiOff size={12} className="text-warning" /><span className="text-warning">已暂停</span></>
            ) : (
              <><Wifi size={12} className="text-success" /><span className="text-success">监控中</span></>
            )}
          </div>
          {failedCount > 0 && (
            <div className="text-xs text-danger">{failedCount} 个失败任务</div>
          )}
        </div>
      </nav>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        <div className="drag-region h-8 bg-base" />
        <div className="px-6 pb-6">
          <Routes>
            <Route path="/setup" element={<SetupGuide />} />
            <Route path="/" element={<Dashboard />} />
            <Route path="/folders" element={<WatchFolders />} />
            <Route path="/mappings" element={<NotebookMapping />} />
            <Route path="/adapters" element={<AdapterSettings />} />
            <Route path="/logs" element={<LogsPage />} />
          </Routes>
        </div>
      </main>

      {showGuidePopup && (
        <div className="absolute inset-0 z-50 bg-black/45 flex items-center justify-center p-4 no-drag">
          <div className="w-full max-w-xl bg-surface border border-border rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">欢迎使用 NotebookLM Syncer</h2>
              <p className="text-sm text-text-secondary mt-2">
                检测到关键配置尚未完成。建议先进入“配置引导”，3-5 分钟即可完成首次同步配置。
              </p>
            </div>
            <div className="text-xs text-text-secondary bg-elevated border border-border rounded px-3 py-2">
              关键步骤包括：选择适配器、完成 Google Drive 授权、添加监控文件夹、配置 Notebook 映射。
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={dismissGuidePopup}
                className="px-3 py-1.5 border border-border rounded text-sm hover:border-accent transition-colors"
              >
                稍后再说
              </button>
              <button
                onClick={goToGuide}
                className="px-3 py-1.5 bg-accent-dim text-accent rounded text-sm hover:bg-accent/30 transition-colors"
              >
                去配置引导
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
