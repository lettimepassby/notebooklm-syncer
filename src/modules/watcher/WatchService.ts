import chokidar, { FSWatcher } from 'chokidar';
import path from 'path';
import { randomUUID } from 'crypto';
import { minimatch } from 'minimatch';
import type { FileEvent, FileEventType, WatchFolder } from '../../shared/types/index';
import { SUPPORTED_EXTENSIONS } from '../../shared/types/index';
import { LogService } from '../logging/LogService';

type FileEventCallback = (event: FileEvent) => void;

interface WatcherEntry {
  folder: WatchFolder;
  watcher: FSWatcher;
  debounceTimers: Map<string, ReturnType<typeof setTimeout>>;
  paused: boolean;
}

/**
 * WatchService: manages chokidar file watchers for each registered folder.
 * Debounces events per-file, filters by extension and ignore patterns.
 */
export class WatchService {
  private static instance: WatchService;
  private entries: Map<string, WatcherEntry> = new Map();
  private callbacks: Set<FileEventCallback> = new Set();
  private readonly CTX = 'WatchService';

  private constructor() {}

  static getInstance(): WatchService {
    if (!WatchService.instance) WatchService.instance = new WatchService();
    return WatchService.instance;
  }

  /**
   * Start watching a folder. Idempotent – restarts if already watching.
   */
  startFolder(folder: WatchFolder): void {
    if (this.entries.has(folder.id)) this.stopFolder(folder.id);

    const log = LogService.getInstance();
    log.info(`Starting watcher: ${folder.path}`, this.CTX);

    const ignored = this.buildIgnored(folder.ignorePatterns);

    const watcher = chokidar.watch(folder.path, {
      persistent: true,
      ignoreInitial: false,
      ignored,
      followSymlinks: false,
      depth: 99,
      awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 },
    });

    const entry: WatcherEntry = {
      folder,
      watcher,
      debounceTimers: new Map(),
      paused: false,
    };

    const emit = (type: FileEventType, filePath: string) => {
      if (entry.paused) return;
      if (!this.isSupportedExtension(filePath)) return;
      this.debounce(entry, type, filePath, folder);
    };

    watcher.on('add', (p) => emit('add', p));
    watcher.on('change', (p) => emit('change', p));
    watcher.on('unlink', (p) => emit('unlink', p));
    watcher.on('error', (err) =>
      log.error(`Watcher error in ${folder.path}`, this.CTX, err)
    );
    watcher.on('ready', () =>
      log.info(`Watcher ready: ${folder.path}`, this.CTX)
    );

    this.entries.set(folder.id, entry);
  }

  stopFolder(folderId: string): void {
    const entry = this.entries.get(folderId);
    if (!entry) return;
    entry.debounceTimers.forEach((t) => clearTimeout(t));
    entry.watcher.close().catch(() => {});
    this.entries.delete(folderId);
    LogService.getInstance().info(`Watcher stopped: ${entry.folder.path}`, this.CTX);
  }

  pauseFolder(folderId: string): void {
    const entry = this.entries.get(folderId);
    if (entry) {
      entry.paused = true;
      LogService.getInstance().info(`Watcher paused: ${entry.folder.path}`, this.CTX);
    }
  }

  resumeFolder(folderId: string): void {
    const entry = this.entries.get(folderId);
    if (entry) {
      entry.paused = false;
      LogService.getInstance().info(`Watcher resumed: ${entry.folder.path}`, this.CTX);
    }
  }

  stopAll(): void {
    for (const id of this.entries.keys()) this.stopFolder(id);
  }

  pauseAll(): void {
    for (const id of this.entries.keys()) this.pauseFolder(id);
  }

  resumeAll(): void {
    for (const id of this.entries.keys()) this.resumeFolder(id);
  }

  isWatching(folderId: string): boolean {
    return this.entries.has(folderId);
  }

  isPaused(folderId: string): boolean {
    return this.entries.get(folderId)?.paused ?? false;
  }

  getStatus(): Record<string, { watching: boolean; paused: boolean; path: string }> {
    const result: Record<string, { watching: boolean; paused: boolean; path: string }> = {};
    for (const [id, entry] of this.entries) {
      result[id] = {
        watching: true,
        paused: entry.paused,
        path: entry.folder.path,
      };
    }
    return result;
  }

  onFileEvent(callback: FileEventCallback): () => void {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  private debounce(
    entry: WatcherEntry,
    type: FileEventType,
    filePath: string,
    folder: WatchFolder
  ): void {
    const key = `${type}:${filePath}`;
    const existing = entry.debounceTimers.get(key);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      entry.debounceTimers.delete(key);
      const event: FileEvent = {
        id: randomUUID(),
        type,
        filePath,
        relativePath: path.relative(folder.path, filePath),
        watchFolderId: folder.id,
        detectedAt: Date.now(),
        extension: path.extname(filePath).toLowerCase(),
      };
      this.callbacks.forEach((fn) => {
        try {
          fn(event);
        } catch (err) {
          LogService.getInstance().error('FileEvent callback error', this.CTX, err);
        }
      });
    }, folder.debounceMs);

    entry.debounceTimers.set(key, timer);
  }

  private isSupportedExtension(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return (SUPPORTED_EXTENSIONS as readonly string[]).includes(ext);
  }

  private buildIgnored(extraPatterns: string[]): (string | RegExp)[] {
    const defaults = [
      '**/.git/**',
      '**/.obsidian/**',
      '**/node_modules/**',
      '**/.tmp',
      '**/~$*',
      /[\/\\]\../, // hidden files
    ];
    const extra = extraPatterns.map(
      (p) => (filePath: string) => minimatch(filePath, p, { matchBase: true })
    );
    return [...defaults, ...extra] as (string | RegExp)[];
  }
}
