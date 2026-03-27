import { randomUUID } from 'crypto';
import type {
  AppSettings,
  WatchFolder,
  NotebookMapping,
  SyncMode,
  AdapterType,
} from '../../shared/types/index';
import { DEFAULT_SETTINGS } from '../../shared/types/index';
import { DatabaseService } from '../storage/DatabaseService';
import { LogService } from '../logging/LogService';

/**
 * SettingsService: persists app settings, watch folders, and notebook mappings
 * in SQLite. All state is stored as normalized rows or JSON key-value.
 */
export class SettingsService {
  private static instance: SettingsService;
  private readonly CTX = 'SettingsService';

  private constructor() {}

  static getInstance(): SettingsService {
    if (!SettingsService.instance)
      SettingsService.instance = new SettingsService();
    return SettingsService.instance;
  }

  // ---- App Settings ----

  getSettings(): AppSettings {
    const db = DatabaseService.getInstance().getDb();
    const rows = db.prepare('SELECT key, value FROM app_settings').all() as {
      key: string;
      value: string;
    }[];
    const map: Record<string, unknown> = {};
    rows.forEach((r) => {
      try {
        map[r.key] = JSON.parse(r.value);
      } catch {
        map[r.key] = r.value;
      }
    });
    return { ...DEFAULT_SETTINGS, ...map } as AppSettings;
  }

  updateSettings(partial: Partial<AppSettings>): void {
    const db = DatabaseService.getInstance().getDb();
    const upsert = db.prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    const transaction = db.transaction(() => {
      for (const [k, v] of Object.entries(partial)) {
        upsert.run(k, JSON.stringify(v));
      }
    });
    transaction();
    LogService.getInstance().info('Settings updated', this.CTX, { keys: Object.keys(partial) });
  }

  // ---- Watch Folders ----

  getFolders(): WatchFolder[] {
    const rows = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM watch_folders ORDER BY created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map(this.rowToFolder);
  }

  getFolderById(id: string): WatchFolder | undefined {
    const row = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM watch_folders WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToFolder(row) : undefined;
  }

  addFolder(data: Omit<WatchFolder, 'id' | 'createdAt' | 'updatedAt'>): WatchFolder {
    const folder: WatchFolder = {
      ...data,
      id: randomUUID(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    DatabaseService.getInstance()
      .getDb()
      .prepare(
        `INSERT INTO watch_folders
          (id, path, label, sync_mode, notebook_id, google_doc_id, enabled, ignore_patterns, debounce_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        folder.id, folder.path, folder.label ?? null,
        folder.syncMode, folder.notebookId ?? null, folder.googleDocId ?? null,
        folder.enabled ? 1 : 0,
        JSON.stringify(folder.ignorePatterns),
        folder.debounceMs, folder.createdAt, folder.updatedAt
      );
    LogService.getInstance().info(`Folder added: ${folder.path}`, this.CTX);
    return folder;
  }

  updateFolder(id: string, data: Partial<Omit<WatchFolder, 'id' | 'createdAt'>>): void {
    const folder = this.getFolderById(id);
    if (!folder) throw new Error(`Folder not found: ${id}`);
    const updated = { ...folder, ...data, updatedAt: Date.now() };
    DatabaseService.getInstance()
      .getDb()
      .prepare(
        `UPDATE watch_folders SET
          path=?, label=?, sync_mode=?, notebook_id=?, google_doc_id=?,
          enabled=?, ignore_patterns=?, debounce_ms=?, updated_at=?
         WHERE id=?`
      )
      .run(
        updated.path, updated.label ?? null, updated.syncMode,
        updated.notebookId ?? null, updated.googleDocId ?? null,
        updated.enabled ? 1 : 0,
        JSON.stringify(updated.ignorePatterns),
        updated.debounceMs, updated.updatedAt, id
      );
  }

  removeFolder(id: string): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare('DELETE FROM watch_folders WHERE id = ?')
      .run(id);
    LogService.getInstance().info(`Folder removed: ${id}`, this.CTX);
  }

  // ---- Notebook Mappings ----

  getMappings(): NotebookMapping[] {
    const rows = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM notebook_mappings ORDER BY created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map(this.rowToMapping);
  }

  upsertMapping(data: Omit<NotebookMapping, 'id' | 'createdAt' | 'updatedAt'>): NotebookMapping {
    const db = DatabaseService.getInstance().getDb();
    const existing = db
      .prepare('SELECT id FROM notebook_mappings WHERE watch_folder_id = ?')
      .get(data.watchFolderId) as { id: string } | undefined;
    const now = Date.now();
    if (existing) {
      db.prepare(
        `UPDATE notebook_mappings SET
          notebook_id=?, notebook_title=?, google_doc_id=?, google_doc_url=?,
          adapter_type=?, sync_mode=?, updated_at=?
         WHERE id=?`
      ).run(
        data.notebookId, data.notebookTitle, data.googleDocId ?? null,
        data.googleDocUrl ?? null, data.adapterType, data.syncMode, now, existing.id
      );
      return { ...data, id: existing.id, createdAt: now, updatedAt: now };
    } else {
      const id = randomUUID();
      db.prepare(
        `INSERT INTO notebook_mappings
          (id, watch_folder_id, notebook_id, notebook_title, google_doc_id, google_doc_url, adapter_type, sync_mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id, data.watchFolderId, data.notebookId, data.notebookTitle,
        data.googleDocId ?? null, data.googleDocUrl ?? null,
        data.adapterType, data.syncMode, now, now
      );
      return { ...data, id, createdAt: now, updatedAt: now };
    }
  }

  private rowToFolder(row: Record<string, unknown>): WatchFolder {
    return {
      id: row['id'] as string,
      path: row['path'] as string,
      label: (row['label'] as string | null) ?? undefined,
      syncMode: row['sync_mode'] as SyncMode,
      notebookId: (row['notebook_id'] as string | null) ?? undefined,
      googleDocId: (row['google_doc_id'] as string | null) ?? undefined,
      enabled: (row['enabled'] as number) === 1,
      ignorePatterns: JSON.parse(row['ignore_patterns'] as string) as string[],
      debounceMs: row['debounce_ms'] as number,
      createdAt: row['created_at'] as number,
      updatedAt: row['updated_at'] as number,
    };
  }

  private rowToMapping(row: Record<string, unknown>): NotebookMapping {
    return {
      id: row['id'] as string,
      watchFolderId: row['watch_folder_id'] as string,
      notebookId: row['notebook_id'] as string,
      notebookTitle: row['notebook_title'] as string,
      googleDocId: (row['google_doc_id'] as string | null) ?? undefined,
      googleDocUrl: (row['google_doc_url'] as string | null) ?? undefined,
      adapterType: row['adapter_type'] as AdapterType,
      syncMode: row['sync_mode'] as SyncMode,
      createdAt: row['created_at'] as number,
      updatedAt: row['updated_at'] as number,
    };
  }
}
