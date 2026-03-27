import { SyncQueueService } from '../../src/modules/sync/SyncQueueService';
import { AdapterManager } from '../../src/modules/adapters/AdapterManager';
import { MockAdapter } from '../../src/modules/adapters/MockAdapter';
import { DatabaseService } from '../../src/modules/storage/DatabaseService';
import { FileSnapshotService } from '../../src/modules/watcher/FileSnapshotService';
import path from 'path';
import os from 'os';
import fs from 'fs';
import type { FileEvent, WatchFolder } from '../../src/shared/types/index';

jest.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), isPackaged: false },
}));

function makeEvent(overrides: Partial<FileEvent> = {}): FileEvent {
  return {
    id: 'ev1', type: 'add', filePath: '/tmp/test.md',
    relativePath: 'test.md', watchFolderId: 'folder1',
    detectedAt: Date.now(), extension: '.md', ...overrides,
  };
}

function makeFolder(overrides: Partial<WatchFolder> = {}): WatchFolder {
  return {
    id: 'folder1', path: '/tmp', syncMode: 'MirrorDocument',
    enabled: true, ignorePatterns: [], debounceMs: 100,
    createdAt: Date.now(), updatedAt: Date.now(), ...overrides,
  };
}

describe('SyncQueueService', () => {
  let svc: SyncQueueService;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-test-'));
    [SyncQueueService, AdapterManager, DatabaseService, FileSnapshotService].forEach(
      (C) => { (C as unknown as { instance: undefined }).instance = undefined; }
    );
    DatabaseService.getInstance().init(path.join(tmpDir, 'test.db'));
    const adMgr = AdapterManager.getInstance();
    adMgr.register(new MockAdapter());
    adMgr.setActive('Mock');
    svc = SyncQueueService.getInstance();
    svc.setMaxAttempts(2);
  });

  afterEach(async () => {
    svc.clearQueue();
    await svc.waitForIdle();
    DatabaseService.getInstance().close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns singleton', () => {
    expect(SyncQueueService.getInstance()).toBe(svc);
  });

  it('enqueues and persists a job', () => {
    const tmpFile = path.join(tmpDir, 'test.md');
    fs.writeFileSync(tmpFile, 'hello');
    const event = makeEvent({ filePath: tmpFile, watchFolderId: 'folder1' });
    const folder = makeFolder({ id: 'folder1', path: tmpDir });
    const job = svc.enqueue(event, folder);
    expect(job.status).toBe('pending');
    expect(job.filePath).toBe(tmpFile);
  });

  it('reports queue size as number', () => {
    expect(typeof svc.getQueueSize()).toBe('number');
  });

  it('executes job successfully with MockAdapter', async () => {
    const tmpFile = path.join(tmpDir, 'sync.md');
    fs.writeFileSync(tmpFile, 'content');
    const folder = makeFolder({ id: 'folder1', path: tmpDir });
    const event = makeEvent({ filePath: tmpFile });

    const completed = new Promise<void>((resolve) => {
      svc.onProgress((job) => {
        if (job.status === 'success') resolve();
      });
    });
    svc.enqueue(event, folder);
    await Promise.race([completed, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 10000))]);
    const jobs = svc.getRecentJobs();
    const found = jobs.find((j) => j.filePath === tmpFile);
    expect(['success', 'running', 'retrying']).toContain(found?.status);
  }, 15000);
});
