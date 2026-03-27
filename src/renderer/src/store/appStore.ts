import { create } from 'zustand';
import type {
  AppSettings,
  WatchFolder,
  SyncJob,
  LogEntry,
  NotebookMapping,
  AdapterType,
  AdapterHealth,
  FileEvent,
} from '@shared/types/index';

interface AppState {
  // Settings
  settings: AppSettings | null;
  setSettings: (s: AppSettings) => void;

  // Folders
  folders: WatchFolder[];
  setFolders: (f: WatchFolder[]) => void;
  upsertFolder: (f: WatchFolder) => void;
  removeFolder: (id: string) => void;

  // Sync jobs
  syncJobs: SyncJob[];
  setSyncJobs: (jobs: SyncJob[]) => void;
  upsertSyncJob: (job: SyncJob) => void;

  // Log entries (last 500)
  logs: LogEntry[];
  addLog: (entry: LogEntry) => void;
  clearLogs: () => void;

  // File events (recent 50)
  recentEvents: FileEvent[];
  addEvent: (e: FileEvent) => void;

  // Adapter state
  adapterTypes: AdapterType[];
  setAdapterTypes: (t: AdapterType[]) => void;
  adapterHealth: Record<string, AdapterHealth>;
  setAdapterHealth: (h: Record<string, AdapterHealth>) => void;

  // Notebook mappings
  mappings: NotebookMapping[];
  setMappings: (m: NotebookMapping[]) => void;

  // Watch status
  watchStatus: Record<string, { watching: boolean; paused: boolean; path: string }>;
  setWatchStatus: (s: Record<string, { watching: boolean; paused: boolean; path: string }>) => void;

  // Global UI
  globalPaused: boolean;
  setGlobalPaused: (v: boolean) => void;
}

export const useAppStore = create<AppState>()((set) => ({
  settings: null,
  setSettings: (settings) => set({ settings }),

  folders: [],
  setFolders: (folders) => set({ folders }),
  upsertFolder: (folder) =>
    set((s) => ({
      folders: s.folders.some((f) => f.id === folder.id)
        ? s.folders.map((f) => (f.id === folder.id ? folder : f))
        : [...s.folders, folder],
    })),
  removeFolder: (id) => set((s) => ({ folders: s.folders.filter((f) => f.id !== id) })),

  syncJobs: [],
  setSyncJobs: (syncJobs) => set({ syncJobs }),
  upsertSyncJob: (job) =>
    set((s) => ({
      syncJobs: s.syncJobs.some((j) => j.id === job.id)
        ? s.syncJobs.map((j) => (j.id === job.id ? job : j))
        : [job, ...s.syncJobs].slice(0, 100),
    })),

  logs: [],
  addLog: (entry) => set((s) => ({ logs: [entry, ...s.logs].slice(0, 500) })),
  clearLogs: () => set({ logs: [] }),

  recentEvents: [],
  addEvent: (e) => set((s) => ({ recentEvents: [e, ...s.recentEvents].slice(0, 50) })),

  adapterTypes: [],
  setAdapterTypes: (adapterTypes) => set({ adapterTypes }),
  adapterHealth: {},
  setAdapterHealth: (adapterHealth) => set({ adapterHealth }),

  mappings: [],
  setMappings: (mappings) => set({ mappings }),

  watchStatus: {},
  setWatchStatus: (watchStatus) => set({ watchStatus }),

  globalPaused: false,
  setGlobalPaused: (globalPaused) => set({ globalPaused }),
}));
