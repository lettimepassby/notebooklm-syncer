import { createHash } from 'crypto';
import fs from 'fs';
import { randomUUID } from 'crypto';
import path from 'path';
import type { FileSnapshot } from '../../shared/types/index';
import { DatabaseService } from '../storage/DatabaseService';
import { LogService } from '../logging/LogService';

/**
 * FileSnapshotService: tracks per-file content hash + mtime to avoid
 * redundant syncs when file content has not actually changed.
 */
export class FileSnapshotService {
  private static instance: FileSnapshotService;
  private readonly CTX = 'FileSnapshotService';

  private constructor() {}

  static getInstance(): FileSnapshotService {
    if (!FileSnapshotService.instance)
      FileSnapshotService.instance = new FileSnapshotService();
    return FileSnapshotService.instance;
  }

  /**
   * Returns true if the file content has genuinely changed since last snapshot.
   * Also upserts the snapshot record.
   */
  async hasChanged(watchFolderId: string, filePath: string, folderRoot: string): Promise<boolean> {
    let stats: fs.Stats;
    try {
      stats = fs.statSync(filePath);
    } catch {
      // File deleted – treat as changed so unlink event propagates
      return true;
    }

    const existing = this.getSnapshot(filePath);
    if (!existing) return true;
    if (!existing.lastSyncedAt) return true;

    // Quick mtime check first
    if (stats.mtimeMs <= existing.mtime) return false;

    // Full hash check
    const hash = await this.hashFile(filePath);
    return hash !== existing.contentHash;
  }

  async upsertSnapshot(
    watchFolderId: string,
    filePath: string,
    folderRoot: string
  ): Promise<FileSnapshot> {
    const now = Date.now();
    let stats: fs.Stats;
    let hash = '';
    try {
      stats = fs.statSync(filePath);
      hash = await this.hashFile(filePath);
    } catch {
      stats = { mtimeMs: now, size: 0 } as fs.Stats;
    }

    const relativePath = path.relative(folderRoot, filePath);
    const existing = this.getSnapshot(filePath);
    const db = DatabaseService.getInstance().getDb();

    if (existing) {
      db.prepare(
        `UPDATE file_snapshots
         SET content_hash=?, mtime=?, file_size=?, updated_at=?
         WHERE id=?`
      ).run(hash, stats.mtimeMs, stats.size, now, existing.id);
      return { ...existing, contentHash: hash, mtime: stats.mtimeMs, fileSize: stats.size, updatedAt: now };
    } else {
      const snap: FileSnapshot = {
        id: randomUUID(),
        watchFolderId,
        filePath,
        relativePath,
        contentHash: hash,
        mtime: stats.mtimeMs,
        fileSize: stats.size,
        createdAt: now,
        updatedAt: now,
      };
      db.prepare(
        `INSERT INTO file_snapshots
          (id, watch_folder_id, file_path, relative_path, content_hash, mtime, file_size, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        snap.id, snap.watchFolderId, snap.filePath, snap.relativePath,
        snap.contentHash, snap.mtime, snap.fileSize, snap.createdAt, snap.updatedAt
      );
      return snap;
    }
  }

  markSynced(filePath: string): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare('UPDATE file_snapshots SET last_synced_at = ? WHERE file_path = ?')
      .run(Date.now(), filePath);
  }

  deleteSnapshot(filePath: string): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare('DELETE FROM file_snapshots WHERE file_path = ?')
      .run(filePath);
  }

  getSnapshot(filePath: string): FileSnapshot | undefined {
    const row = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM file_snapshots WHERE file_path = ?')
      .get(filePath) as Record<string, unknown> | undefined;
    return row ? this.rowToSnapshot(row) : undefined;
  }

  getSnapshotsForFolder(watchFolderId: string): FileSnapshot[] {
    const rows = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM file_snapshots WHERE watch_folder_id = ?')
      .all(watchFolderId) as Record<string, unknown>[];
    return rows.map(this.rowToSnapshot);
  }

  private async hashFile(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = fs.createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }

  private rowToSnapshot(row: Record<string, unknown>): FileSnapshot {
    return {
      id: row['id'] as string,
      watchFolderId: row['watch_folder_id'] as string,
      filePath: row['file_path'] as string,
      relativePath: row['relative_path'] as string,
      contentHash: row['content_hash'] as string,
      mtime: row['mtime'] as number,
      fileSize: row['file_size'] as number,
      lastSyncedAt: (row['last_synced_at'] as number | null) ?? undefined,
      createdAt: row['created_at'] as number,
      updatedAt: row['updated_at'] as number,
    };
  }
}
