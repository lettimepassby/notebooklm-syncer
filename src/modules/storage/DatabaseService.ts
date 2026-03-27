import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { app } from 'electron';

/**
 * DatabaseService: SQLite singleton. Call init() once at startup.
 */
export class DatabaseService {
  private static instance: DatabaseService;
  private db!: Database.Database;

  private constructor() {}

  static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService();
    }
    return DatabaseService.instance;
  }

  init(dbPath?: string): void {
    const resolvedPath =
      dbPath ?? path.join(app.getPath('userData'), 'notebooklm-syncer.db');
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.db = new Database(resolvedPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  getDb(): Database.Database {
    if (!this.db) throw new Error('DatabaseService not initialized. Call init() first.');
    return this.db;
  }

  close(): void {
    this.db?.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_version (
        version    INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);
    const row = this.db
      .prepare('SELECT MAX(version) as v FROM schema_version')
      .get() as { v: number | null };
    const cur = row?.v ?? 0;
    if (cur < 1) {
      this.migration1();
      this.db
        .prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)')
        .run(1, Date.now());
    }
  }

  private migration1(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watch_folders (
        id              TEXT PRIMARY KEY,
        path            TEXT NOT NULL UNIQUE,
        label           TEXT,
        sync_mode       TEXT NOT NULL DEFAULT 'MirrorDocument',
        notebook_id     TEXT,
        google_doc_id   TEXT,
        enabled         INTEGER NOT NULL DEFAULT 1,
        ignore_patterns TEXT NOT NULL DEFAULT '[]',
        debounce_ms     INTEGER NOT NULL DEFAULT 5000,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_snapshots (
        id              TEXT PRIMARY KEY,
        watch_folder_id TEXT NOT NULL REFERENCES watch_folders(id) ON DELETE CASCADE,
        file_path       TEXT NOT NULL UNIQUE,
        relative_path   TEXT NOT NULL,
        content_hash    TEXT NOT NULL,
        mtime           INTEGER NOT NULL,
        file_size       INTEGER NOT NULL DEFAULT 0,
        last_synced_at  INTEGER,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_jobs (
        id              TEXT PRIMARY KEY,
        watch_folder_id TEXT NOT NULL REFERENCES watch_folders(id) ON DELETE CASCADE,
        file_event_id   TEXT,
        file_path       TEXT NOT NULL,
        event_type      TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'pending',
        adapter_type    TEXT NOT NULL,
        attempts        INTEGER NOT NULL DEFAULT 0,
        max_attempts    INTEGER NOT NULL DEFAULT 3,
        last_attempt_at INTEGER,
        next_retry_at   INTEGER,
        error           TEXT,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_attempts (
        id             TEXT PRIMARY KEY,
        sync_job_id    TEXT NOT NULL REFERENCES sync_jobs(id) ON DELETE CASCADE,
        attempt_number INTEGER NOT NULL,
        status         TEXT NOT NULL,
        error          TEXT,
        duration_ms    INTEGER NOT NULL DEFAULT 0,
        created_at     INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notebook_mappings (
        id              TEXT PRIMARY KEY,
        watch_folder_id TEXT NOT NULL REFERENCES watch_folders(id) ON DELETE CASCADE,
        notebook_id     TEXT NOT NULL,
        notebook_title  TEXT NOT NULL,
        google_doc_id   TEXT,
        google_doc_url  TEXT,
        adapter_type    TEXT NOT NULL,
        sync_mode       TEXT NOT NULL,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS adapter_credentials_meta (
        adapter_type TEXT PRIMARY KEY,
        has_cookie   INTEGER NOT NULL DEFAULT 0,
        has_token    INTEGER NOT NULL DEFAULT 0,
        validated_at INTEGER,
        updated_at   INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS logs (
        id         TEXT PRIMARY KEY,
        level      TEXT NOT NULL,
        message    TEXT NOT NULL,
        context    TEXT,
        stack      TEXT,
        meta       TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_file_snapshots_folder ON file_snapshots(watch_folder_id);
      CREATE INDEX IF NOT EXISTS idx_sync_jobs_status ON sync_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_sync_jobs_folder ON sync_jobs(watch_folder_id);
      CREATE INDEX IF NOT EXISTS idx_logs_level ON logs(level);
      CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at);
    `);
  }
}
