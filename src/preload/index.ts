import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/types/index';
import type {
  WatchFolder,
  AppSettings,
  AdapterType,
  LogLevel,
  NotebookMapping,
} from '../shared/types/index';

/**
 * Preload: exposes a typed, safe API to the renderer via contextBridge.
 * No node/electron internals leak into the renderer.
 */
const api = {
  // Watch control
  watch: {
    getStatus: () => ipcRenderer.invoke(IPC.WATCH_STATUS),
    pause: () => ipcRenderer.invoke(IPC.WATCH_PAUSE),
    resume: () => ipcRenderer.invoke(IPC.WATCH_RESUME),
    onEvent: (cb: (event: unknown) => void) => {
      ipcRenderer.on(IPC.WATCH_EVENT, (_e, payload) => cb(payload));
      return () => ipcRenderer.removeAllListeners(IPC.WATCH_EVENT);
    },
  },

  // Folders
  folders: {
    get: (): Promise<WatchFolder[]> => ipcRenderer.invoke(IPC.FOLDERS_GET),
    add: (data: Omit<WatchFolder, 'id' | 'createdAt' | 'updatedAt'>) =>
      ipcRenderer.invoke(IPC.FOLDERS_ADD, data),
    update: (id: string, data: Partial<WatchFolder>) =>
      ipcRenderer.invoke(IPC.FOLDERS_UPDATE, id, data),
    remove: (id: string) => ipcRenderer.invoke(IPC.FOLDERS_REMOVE, id),
    pickDialog: (): Promise<string | null> => ipcRenderer.invoke(IPC.FOLDER_PICK_DIALOG),
  },

  // Sync
  sync: {
    getJobs: (limit?: number) => ipcRenderer.invoke(IPC.SYNC_JOBS_GET, limit),
    triggerFull: (folderId: string) => ipcRenderer.invoke(IPC.SYNC_TRIGGER_FULL, folderId),
    cancel: (jobId: string) => ipcRenderer.invoke(IPC.SYNC_CANCEL, jobId),
    delete: (jobId: string) => ipcRenderer.invoke(IPC.SYNC_DELETE, jobId),
    retryFailed: (jobId?: string) => ipcRenderer.invoke(IPC.SYNC_RETRY_FAILED, jobId),
    onProgress: (cb: (job: unknown) => void) => {
      ipcRenderer.on(IPC.SYNC_PROGRESS, (_e, payload) => cb(payload));
      return () => ipcRenderer.removeAllListeners(IPC.SYNC_PROGRESS);
    },
  },

  // Settings
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.SETTINGS_GET),
    update: (data: Partial<AppSettings>) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, data),
    export: () => ipcRenderer.invoke(IPC.SETTINGS_EXPORT),
    import: (data: unknown) => ipcRenderer.invoke(IPC.SETTINGS_IMPORT, data),
  },

  // Credentials
  creds: {
    set: (adapterType: AdapterType, key: string, value: string) =>
      ipcRenderer.invoke(IPC.CREDS_SET, adapterType, key, value),
    getMeta: () => ipcRenderer.invoke(IPC.CREDS_GET_META),
    delete: (adapterType: AdapterType, key: string) =>
      ipcRenderer.invoke(IPC.CREDS_DELETE, adapterType, key),
    validate: (adapterType: AdapterType) =>
      ipcRenderer.invoke(IPC.CREDS_VALIDATE, adapterType),
    loginGoogleDrive: (): Promise<{ email?: string; expiresAt?: number }> =>
      ipcRenderer.invoke(IPC.CREDS_LOGIN_GOOGLE_DRIVE),
  },

  // Adapters
  adapters: {
    getAll: (): Promise<AdapterType[]> => ipcRenderer.invoke(IPC.ADAPTER_GET_ALL),
    setActive: (type: AdapterType) => ipcRenderer.invoke(IPC.ADAPTER_SET_ACTIVE, type),
    healthCheck: () => ipcRenderer.invoke(IPC.ADAPTER_HEALTH_CHECK),
    install: (packageName: string, exportName?: string): Promise<{ type: AdapterType; all: AdapterType[] }> =>
      ipcRenderer.invoke(IPC.ADAPTER_INSTALL, packageName, exportName),
  },

  // Notebook mappings
  notebooks: {
    getMappings: (): Promise<NotebookMapping[]> => ipcRenderer.invoke(IPC.NOTEBOOKS_MAPPINGS_GET),
    setMapping: (data: Omit<NotebookMapping, 'id' | 'createdAt' | 'updatedAt'>) =>
      ipcRenderer.invoke(IPC.NOTEBOOKS_MAPPINGS_SET, data),
    list: () => ipcRenderer.invoke(IPC.NOTEBOOKS_LIST),
  },

  // Logs
  logs: {
    get: (limit?: number, level?: LogLevel) => ipcRenderer.invoke(IPC.LOGS_GET, limit, level),
    clear: () => ipcRenderer.invoke(IPC.LOGS_CLEAR),
    export: () => ipcRenderer.invoke(IPC.LOGS_EXPORT),
    onEntry: (cb: (entry: unknown) => void) => {
      ipcRenderer.on(IPC.LOG_ENTRY, (_e, payload) => cb(payload));
      return () => ipcRenderer.removeAllListeners(IPC.LOG_ENTRY);
    },
  },

  // App
  app: {
    version: (): Promise<string> => ipcRenderer.invoke(IPC.APP_VERSION),
    quit: () => ipcRenderer.invoke(IPC.APP_QUIT),
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);

export type ElectronAPI = typeof api;
