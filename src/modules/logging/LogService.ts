import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import type { LogEntry, LogLevel } from '../../shared/types/index';
import { DatabaseService } from '../storage/DatabaseService';

type LogListener = (entry: LogEntry) => void;

/**
 * LogService: structured logging with DB persistence, file output,
 * level filtering, and listener-based real-time delivery to renderer.
 */
export class LogService {
  private static instance: LogService;
  private listeners: Set<LogListener> = new Set();
  private minLevel: LogLevel = 'info';
  private logFilePath?: string;
  private readonly levelOrder: Record<LogLevel, number> = {
    info: 0,
    warning: 1,
    error: 2,
    fatal: 3,
  };

  private constructor() {}

  static getInstance(): LogService {
    if (!LogService.instance) LogService.instance = new LogService();
    return LogService.instance;
  }

  init(minLevel: LogLevel = 'info'): void {
    this.minLevel = minLevel;
    const logsDir = path.join(app.getPath('userData'), 'logs');
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    this.logFilePath = path.join(logsDir, `app-${new Date().toISOString().slice(0, 10)}.log`);
  }

  setMinLevel(level: LogLevel): void {
    this.minLevel = level;
  }

  addListener(fn: LogListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  info(message: string, context?: string, meta?: Record<string, unknown>): void {
    this.log('info', message, context, undefined, meta);
  }

  warning(message: string, context?: string, meta?: Record<string, unknown>): void {
    this.log('warning', message, context, undefined, meta);
  }

  error(message: string, context?: string, err?: unknown, meta?: Record<string, unknown>): void {
    const stack = err instanceof Error ? err.stack : undefined;
    this.log('error', message, context, stack, meta);
  }

  fatal(message: string, context?: string, err?: unknown, meta?: Record<string, unknown>): void {
    const stack = err instanceof Error ? err.stack : undefined;
    this.log('fatal', message, context, stack, meta);
  }

  private log(
    level: LogLevel,
    message: string,
    context?: string,
    stack?: string,
    meta?: Record<string, unknown>
  ): void {
    if (this.levelOrder[level] < this.levelOrder[this.minLevel]) return;

    const entry: LogEntry = {
      id: randomUUID(),
      level,
      message,
      context,
      stack,
      meta,
      createdAt: Date.now(),
    };

    // Persist to DB
    try {
      const db = DatabaseService.getInstance().getDb();
      db.prepare(
        `INSERT INTO logs (id, level, message, context, stack, meta, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        entry.id,
        entry.level,
        entry.message,
        entry.context ?? null,
        entry.stack ?? null,
        entry.meta ? JSON.stringify(entry.meta) : null,
        entry.createdAt
      );
    } catch {
      // DB not ready yet – ignore
    }

    // Write to log file
    if (this.logFilePath) {
      try {
        const line = `[${new Date(entry.createdAt).toISOString()}] [${level.toUpperCase()}] ${context ? `[${context}] ` : ''}${message}\n`;
        fs.appendFileSync(this.logFilePath, line);
      } catch {
        // ignore file write errors
      }
    }

    // Emit to registered listeners (renderer IPC)
    this.listeners.forEach((fn) => {
      try {
        fn(entry);
      } catch {
        // listener error should not crash logger
      }
    });

    // Mirror to console in dev
    if (process.env.NODE_ENV !== 'production') {
      const prefix = `[${level.toUpperCase()}]${context ? ` [${context}]` : ''}`;
      if (level === 'error' || level === 'fatal') console.error(prefix, message, stack ?? '');
      else if (level === 'warning') console.warn(prefix, message);
      else console.log(prefix, message);
    }
  }

  getLogs(limit = 500, level?: LogLevel): LogEntry[] {
    const db = DatabaseService.getInstance().getDb();
    let sql = 'SELECT * FROM logs';
    const params: unknown[] = [];
    if (level) {
      sql += ' WHERE level = ?';
      params.push(level);
    }
    sql += ' ORDER BY created_at DESC LIMIT ?';
    params.push(limit);
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map(this.rowToEntry);
  }

  clearOldLogs(retentionDays: number): void {
    const cutoff = Date.now() - retentionDays * 86400_000;
    DatabaseService.getInstance().getDb()
      .prepare('DELETE FROM logs WHERE created_at < ?')
      .run(cutoff);
  }

  private rowToEntry(row: Record<string, unknown>): LogEntry {
    return {
      id: row['id'] as string,
      level: row['level'] as LogLevel,
      message: row['message'] as string,
      context: (row['context'] as string | null) ?? undefined,
      stack: (row['stack'] as string | null) ?? undefined,
      meta: row['meta'] ? JSON.parse(row['meta'] as string) : undefined,
      createdAt: row['created_at'] as number,
    };
  }
}
