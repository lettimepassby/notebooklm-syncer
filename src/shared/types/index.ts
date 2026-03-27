// ============================================================
// Shared Types - used by both main process and renderer
// ============================================================

export type LogLevel = 'info' | 'warning' | 'error' | 'fatal';
export type FileEventType = 'add' | 'change' | 'unlink' | 'rename';
export type SyncMode = 'MirrorDocument' | 'PerFileSource' | 'Hybrid';
export type SyncStatus = 'pending' | 'running' | 'success' | 'failed' | 'retrying' | 'cancelled';
export type BuiltInAdapterType = 'GoogleDocsBridge' | 'Mock';
export type AdapterType = BuiltInAdapterType | (string & {});
export type AdapterHealth = 'healthy' | 'degraded' | 'unavailable' | 'unknown';

export interface FileEvent {
  id: string;
  type: FileEventType;
  filePath: string;
  relativePath: string;
  watchFolderId: string;
  detectedAt: number;
  fileSize?: number;
  extension: string;
}

export interface WatchFolder {
  id: string;
  path: string;
  label?: string;
  syncMode: SyncMode;
  notebookId?: string;
  googleDocId?: string;
  enabled: boolean;
  ignorePatterns: string[];
  debounceMs: number;
  createdAt: number;
  updatedAt: number;
}

export interface FileSnapshot {
  id: string;
  watchFolderId: string;
  filePath: string;
  relativePath: string;
  contentHash: string;
  mtime: number;
  fileSize: number;
  lastSyncedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SyncJob {
  id: string;
  watchFolderId: string;
  fileEventId?: string;
  filePath: string;
  eventType: FileEventType;
  status: SyncStatus;
  adapterType: AdapterType;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt?: number;
  nextRetryAt?: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncAttempt {
  id: string;
  syncJobId: string;
  attemptNumber: number;
  status: 'success' | 'failed';
  error?: string;
  durationMs: number;
  createdAt: number;
}

export interface NotebookMapping {
  id: string;
  watchFolderId: string;
  notebookId: string;
  notebookTitle: string;
  googleDocId?: string;
  googleDocUrl?: string;
  adapterType: AdapterType;
  syncMode: SyncMode;
  createdAt: number;
  updatedAt: number;
}

export interface LogEntry {
  id: string;
  level: LogLevel;
  message: string;
  context?: string;
  stack?: string;
  meta?: Record<string, unknown>;
  createdAt: number;
}

export interface AppSettings {
  activeAdapterType: AdapterType;
  defaultSyncMode: SyncMode;
  defaultDebounceMs: number;
  defaultIgnorePatterns: string[];
  maxRetries: number;
  autoStart: boolean;
  minimizeToTray: boolean;
  logLevel: LogLevel;
  logRetentionDays: number;
  maxLogEntries: number;
}

export interface GoogleDocsAdapterConfig {
  serviceAccountConfigured: boolean;
  oauth2Configured: boolean;
  defaultFolderId?: string;
  healthCheckIntervalMs: number;
}

// IPC channel constants
export const IPC = {
  WATCH_START: 'watch:start',
  WATCH_STOP: 'watch:stop',
  WATCH_PAUSE: 'watch:pause',
  WATCH_RESUME: 'watch:resume',
  WATCH_STATUS: 'watch:status',
  WATCH_EVENT: 'watch:event',

  FOLDERS_GET: 'folders:get',
  FOLDERS_ADD: 'folders:add',
  FOLDERS_UPDATE: 'folders:update',
  FOLDERS_REMOVE: 'folders:remove',
  FOLDER_PICK_DIALOG: 'folder:pick-dialog',

  SYNC_TRIGGER_FULL: 'sync:trigger-full',
  SYNC_CANCEL: 'sync:cancel',
  SYNC_DELETE: 'sync:delete',
  SYNC_RETRY_FAILED: 'sync:retry-failed',
  SYNC_JOBS_GET: 'sync:jobs-get',
  SYNC_STATUS: 'sync:status',
  SYNC_PROGRESS: 'sync:progress',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_EXPORT: 'settings:export',
  SETTINGS_IMPORT: 'settings:import',

  CREDS_SET: 'creds:set',
  CREDS_GET_META: 'creds:get-meta',
  CREDS_DELETE: 'creds:delete',
  CREDS_VALIDATE: 'creds:validate',
  CREDS_LOGIN_GOOGLE_DRIVE: 'creds:login-google-drive',

  ADAPTER_GET_ALL: 'adapter:get-all',
  ADAPTER_SET_ACTIVE: 'adapter:set-active',
  ADAPTER_HEALTH_CHECK: 'adapter:health-check',
  ADAPTER_INSTALL: 'adapter:install',

  NOTEBOOKS_LIST: 'notebooks:list',
  NOTEBOOKS_MAPPINGS_GET: 'notebooks:mappings-get',
  NOTEBOOKS_MAPPINGS_SET: 'notebooks:mappings-set',

  LOGS_GET: 'logs:get',
  LOGS_CLEAR: 'logs:clear',
  LOGS_EXPORT: 'logs:export',
  LOG_ENTRY: 'log:entry',

  APP_VERSION: 'app:version',
  APP_QUIT: 'app:quit',
} as const;

export type IPCChannel = (typeof IPC)[keyof typeof IPC];

// Default values
export const DEFAULT_SETTINGS: AppSettings = {
  activeAdapterType: 'GoogleDocsBridge',
  defaultSyncMode: 'MirrorDocument',
  defaultDebounceMs: 5000,
  defaultIgnorePatterns: [
    '**/.git/**',
    '**/.obsidian/**',
    '**/node_modules/**',
    '**/.tmp',
    '**/~$*',
    '**/.*',
  ],
  maxRetries: 3,
  autoStart: false,
  minimizeToTray: true,
  logLevel: 'info',
  logRetentionDays: 30,
  maxLogEntries: 5000,
};

export const SUPPORTED_EXTENSIONS = ['.md', '.txt', '.pdf', '.docx', '.html'] as const;
export type SupportedExtension = (typeof SUPPORTED_EXTENSIONS)[number];
