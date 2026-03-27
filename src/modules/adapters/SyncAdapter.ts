import type { AdapterHealth, AdapterType, FileEvent, WatchFolder } from '../../shared/types/index';

/**
 * Base interface every sync adapter must implement.
 */
export interface SyncAdapter {
  readonly type: AdapterType;

  /** Quick reachability check. Must not throw. */
  healthCheck(): Promise<AdapterHealth>;

  /** Process a single file event. Throws on unrecoverable error. */
  handleEvent(event: FileEvent, folder: WatchFolder): Promise<void>;

  /** Full re-sync of an entire folder. */
  fullSync(folder: WatchFolder): Promise<void>;
}

/** Notebook info returned from NotebookLM */
export interface NotebookInfo {
  id: string;
  title: string;
  createdAt?: number;
}

/** Source info within a notebook */
export interface SourceInfo {
  id: string;
  title: string;
  type: 'text' | 'file' | 'drive' | 'url';
  driveResourceId?: string;
  syncStatus?: 'synced' | 'pending' | 'error';
}
