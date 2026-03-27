// eslint-disable-next-line @typescript-eslint/no-require-imports
const PQueueMod = require('p-queue');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pRetryMod = require('p-retry');
// Handle CJS default export wrapping
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PQueue: new (opts: { concurrency: number }) => import('p-queue').default = PQueueMod.default ?? PQueueMod;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pRetry: typeof import('p-retry').default = pRetryMod.default ?? pRetryMod;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PRetryAbortError: new (message: string) => Error = pRetryMod.AbortError ?? pRetryMod.default?.AbortError;

import { randomUUID } from 'crypto';
import path from 'path';
import type { SyncJob, FileEvent, WatchFolder, SyncStatus, AdapterType } from '../../shared/types/index';
import { DatabaseService } from '../storage/DatabaseService';
import { LogService } from '../logging/LogService';
import { AdapterManager } from '../adapters/AdapterManager';
import { FileSnapshotService } from '../watcher/FileSnapshotService';
import { SettingsService } from '../settings/SettingsService';

type JobProgressCallback = (job: SyncJob) => void;

/**
 * SyncQueueService: serial execution queue with deduplication,
 * exponential-backoff retries, and DB persistence.
 */
export class SyncQueueService {
  private static instance: SyncQueueService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private queue: any;
  private listeners: Set<JobProgressCallback> = new Set();
  private readonly CTX = 'SyncQueueService';
  private maxAttempts = 3;

  private constructor() {
    this.queue = new PQueue({ concurrency: 1 });
  }

  static getInstance(): SyncQueueService {
    if (!SyncQueueService.instance)
      SyncQueueService.instance = new SyncQueueService();
    return SyncQueueService.instance;
  }

  setMaxAttempts(n: number): void {
    this.maxAttempts = n;
  }

  recoverInterruptedJobs(): number {
    const db = DatabaseService.getInstance().getDb();
    const now = Date.now();
    const result = db
      .prepare(
        `UPDATE sync_jobs
         SET status='failed',
             error=?,
             updated_at=?
         WHERE status IN ('running', 'retrying', 'pending')`
      )
      .run('任务在上次退出时中断，请重新触发同步。', now);

    if (result.changes > 0) {
      LogService.getInstance().warning(
        `Recovered ${result.changes} interrupted sync jobs`,
        this.CTX
      );
    }
    return result.changes;
  }

  onProgress(fn: JobProgressCallback): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  enqueue(event: FileEvent, folder: WatchFolder): SyncJob {
    const log = LogService.getInstance();
    const adapterType = AdapterManager.getInstance().getActiveType();

    this.cancelPendingForFile(event.filePath);

    const job: SyncJob = {
      id: randomUUID(),
      watchFolderId: event.watchFolderId,
      fileEventId: event.id,
      filePath: event.filePath,
      eventType: event.type,
      status: 'pending',
      adapterType,
      attempts: 0,
      maxAttempts: this.maxAttempts,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.persistJob(job);
    log.info(`Enqueued sync job: ${event.type} ${event.relativePath}`, this.CTX);
    this.queue.add(() => this.executeJob(job, folder));
    return job;
  }

  getQueueSize(): number {
    return (this.queue.size ?? 0) + (this.queue.pending ?? 0);
  }

  async waitForIdle(): Promise<void> {
    return this.queue.onIdle();
  }

  clearQueue(): void {
    this.queue.clear();
    LogService.getInstance().info('Sync queue cleared', this.CTX);
  }

  getRecentJobs(limit = 20): SyncJob[] {
    const rows = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(this.rowToJob);
  }

  cancelJob(jobId: string): boolean {
    const db = DatabaseService.getInstance().getDb();
    const now = Date.now();
    const result = db
      .prepare(
        `UPDATE sync_jobs
         SET status='cancelled', updated_at=?
         WHERE id=? AND status IN ('pending', 'retrying')`
      )
      .run(now, jobId);

    if (result.changes > 0) {
      const row = db.prepare('SELECT * FROM sync_jobs WHERE id = ?').get(jobId) as Record<string, unknown> | undefined;
      if (row) {
        const job = this.rowToJob(row);
        this.listeners.forEach((fn) => { try { fn(job); } catch { /**/ } });
      }
      LogService.getInstance().info(`Sync job cancelled: ${jobId}`, this.CTX);
      return true;
    }
    return false;
  }

  deleteJob(jobId: string): boolean {
    const db = DatabaseService.getInstance().getDb();
    const row = db.prepare('SELECT status FROM sync_jobs WHERE id = ?').get(jobId) as { status?: string } | undefined;
    if (!row) return false;
    if (row.status === 'running' || row.status === 'retrying') {
      throw new Error('任务正在执行或重试中，无法删除，请先等待结束或取消。');
    }

    const result = db.prepare('DELETE FROM sync_jobs WHERE id = ?').run(jobId);
    if (result.changes > 0) {
      LogService.getInstance().info(`Sync job deleted: ${jobId}`, this.CTX);
      return true;
    }
    return false;
  }

  retryFailedJobs(jobId?: string): number {
    const db = DatabaseService.getInstance().getDb();
    const rows = jobId
      ? (db
          .prepare('SELECT * FROM sync_jobs WHERE id = ? AND status = ? LIMIT 1')
          .all(jobId, 'failed') as Record<string, unknown>[])
      : (db
          .prepare('SELECT * FROM sync_jobs WHERE status = ? ORDER BY updated_at DESC LIMIT 50')
          .all('failed') as Record<string, unknown>[]);

    const dedupByPath = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      const filePath = String(row['file_path'] ?? '');
      if (!filePath) continue;
      if (!dedupByPath.has(filePath)) dedupByPath.set(filePath, row);
    }

    let enqueued = 0;
    for (const row of dedupByPath.values()) {
      const job = this.rowToJob(row);
      const folder = SettingsService.getInstance().getFolderById(job.watchFolderId);
      if (!folder || !folder.enabled) continue;

      const event: FileEvent = {
        id: randomUUID(),
        type: job.eventType,
        filePath: job.filePath,
        relativePath: path.relative(folder.path, job.filePath),
        watchFolderId: job.watchFolderId,
        detectedAt: Date.now(),
        extension: path.extname(job.filePath).toLowerCase(),
      };

      this.enqueue(event, folder);
      enqueued++;
    }

    if (enqueued > 0) {
      LogService.getInstance().info(`Re-enqueued ${enqueued} failed jobs`, this.CTX);
    }
    return enqueued;
  }

  private async executeJob(job: SyncJob, folder: WatchFolder): Promise<void> {
    const log = LogService.getInstance();
    const snapshot = FileSnapshotService.getInstance();

    this.updateJobStatus(job, 'running');

    try {
      await pRetry(
        async (attemptNumber: number) => {
          job.attempts = attemptNumber;
          job.lastAttemptAt = Date.now();

          if (job.eventType !== 'unlink') {
            const changed = await snapshot.hasChanged(job.watchFolderId, job.filePath, folder.path);
            if (!changed) {
              log.info(`Skipping unchanged file: ${job.filePath}`, this.CTX);
              return;
            }
          }

          const startMs = Date.now();
          const effectiveFolder = this.resolveEffectiveFolder(folder);
          if (!effectiveFolder.notebookId) {
            throw new Error(
              `未配置目标 Notebook（folder: ${folder.path}）。请在“笔记本映射”中为该文件夹设置 notebookId。`
            );
          }

          const { adapter, fallback } = await AdapterManager.getInstance().getHealthyAdapter();
          if (fallback) {
            throw new Error(
              `当前适配器不可用，已降级到 ${adapter.type}。为避免假成功，本次同步已终止。`
            );
          }
          log.info(
            `Sync dispatch: adapter=${adapter.type}, notebookId=${effectiveFolder.notebookId}`,
            this.CTX
          );

          const fileEvent: FileEvent = {
            id: job.fileEventId ?? randomUUID(),
            type: job.eventType,
            filePath: job.filePath,
            relativePath: job.filePath.replace(folder.path, '').replace(/^\/|^\\/, ''),
            watchFolderId: job.watchFolderId,
            detectedAt: job.createdAt,
            extension: job.filePath.split('.').pop() ?? '',
          };

          try {
            await adapter.handleEvent(fileEvent, effectiveFolder);
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            if (this.isNonRetryableError(msg)) {
              throw new PRetryAbortError(msg);
            }
            throw error;
          }
          const durationMs = Date.now() - startMs;

          if (job.eventType !== 'unlink') {
            await snapshot.upsertSnapshot(job.watchFolderId, job.filePath, folder.path);
            snapshot.markSynced(job.filePath);
          } else {
            snapshot.deleteSnapshot(job.filePath);
          }

          this.persistAttempt(job.id, attemptNumber, 'success', undefined, durationMs);
          log.info(`Sync success: ${job.filePath} (attempt ${attemptNumber})`, this.CTX);
        },
        {
          retries: this.maxAttempts - 1,
          minTimeout: 2000,
          factor: 2,
          onFailedAttempt: (err: { attemptNumber: number; message: string }) => {
            log.warning(
              `Sync attempt ${err.attemptNumber} failed for ${job.filePath}: ${err.message}`,
              this.CTX
            );
            this.persistAttempt(job.id, err.attemptNumber, 'failed', err.message, 0);
            job.nextRetryAt = Date.now() + 2000 * Math.pow(2, err.attemptNumber);
            this.updateJobStatus(job, 'retrying');
          },
        }
      );
      this.updateJobStatus(job, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      job.error = msg;
      this.updateJobStatus(job, 'failed');
      log.error(`Sync failed permanently: ${job.filePath}`, this.CTX, err);
    }
  }

  private isNonRetryableError(message: string): boolean {
    return [
      '返回 HTML 页面',
      'No notebookId configured',
      'Notebook mapping missing',
      '当前适配器不可用，已降级到 Mock',
      'Circuit breaker open',
      'Source verification failed',
      'Google Drive API 未启用或未授权（非重试错误）',
      'Google Drive 查询参数非法（非重试错误）',
      'accessNotConfigured',
      'SERVICE_DISABLED',
    ].some((token) => message.includes(token));
  }

  private cancelPendingForFile(filePath: string): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare(
        `UPDATE sync_jobs SET status='cancelled', updated_at=?
         WHERE file_path=? AND status IN ('pending','retrying')`
      )
      .run(Date.now(), filePath);
  }

  private persistJob(job: SyncJob): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare(
        `INSERT INTO sync_jobs
          (id, watch_folder_id, file_event_id, file_path, event_type, status,
           adapter_type, attempts, max_attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        job.id, job.watchFolderId, job.fileEventId ?? null, job.filePath,
        job.eventType, job.status, job.adapterType,
        job.attempts, job.maxAttempts, job.createdAt, job.updatedAt
      );
  }

  private updateJobStatus(job: SyncJob, status: SyncStatus): void {
    job.status = status;
    job.updatedAt = Date.now();
    DatabaseService.getInstance()
      .getDb()
      .prepare(
        `UPDATE sync_jobs SET status=?, attempts=?, error=?, last_attempt_at=?,
          next_retry_at=?, updated_at=? WHERE id=?`
      )
      .run(
        job.status, job.attempts, job.error ?? null,
        job.lastAttemptAt ?? null, job.nextRetryAt ?? null,
        job.updatedAt, job.id
      );
    this.listeners.forEach((fn) => { try { fn(job); } catch { /**/ } });
  }

  private persistAttempt(
    syncJobId: string,
    attemptNumber: number,
    status: 'success' | 'failed',
    error: string | undefined,
    durationMs: number
  ): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare(
        `INSERT INTO sync_attempts (id, sync_job_id, attempt_number, status, error, duration_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        randomUUID(), syncJobId, attemptNumber, status,
        error ?? null, durationMs, Date.now()
      );
  }

  private rowToJob(row: Record<string, unknown>): SyncJob {
    return {
      id: row['id'] as string,
      watchFolderId: row['watch_folder_id'] as string,
      fileEventId: (row['file_event_id'] as string | null) ?? undefined,
      filePath: row['file_path'] as string,
      eventType: row['event_type'] as SyncJob['eventType'],
      status: row['status'] as SyncStatus,
      adapterType: row['adapter_type'] as AdapterType,
      attempts: row['attempts'] as number,
      maxAttempts: row['max_attempts'] as number,
      lastAttemptAt: (row['last_attempt_at'] as number | null) ?? undefined,
      nextRetryAt: (row['next_retry_at'] as number | null) ?? undefined,
      error: (row['error'] as string | null) ?? undefined,
      createdAt: row['created_at'] as number,
      updatedAt: row['updated_at'] as number,
    };
  }

  private resolveEffectiveFolder(folder: WatchFolder): WatchFolder {
    const mapping = SettingsService.getInstance()
      .getMappings()
      .find((m) => m.watchFolderId === folder.id);

    return {
      ...folder,
      notebookId: folder.notebookId ?? mapping?.notebookId,
      syncMode: mapping?.syncMode ?? folder.syncMode,
    };
  }
}
