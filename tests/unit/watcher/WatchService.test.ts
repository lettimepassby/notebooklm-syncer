import { WatchService } from '../../src/modules/watcher/WatchService';
import path from 'path';
import os from 'os';
import fs from 'fs';

describe('WatchService', () => {
  let svc: WatchService;
  let tmpDir: string;

  beforeEach(() => {
    // Access the singleton via the class (reset between tests by casting)
    (WatchService as unknown as { instance: undefined }).instance = undefined;
    svc = WatchService.getInstance();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nlm-test-'));
  });

  afterEach(async () => {
    svc.stopAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns singleton', () => {
    expect(WatchService.getInstance()).toBe(svc);
  });

  it('registers and calls onFileEvent callback', (done) => {
    const folder = {
      id: 'f1',
      path: tmpDir,
      syncMode: 'MirrorDocument' as const,
      enabled: true,
      ignorePatterns: [],
      debounceMs: 100,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    svc.onFileEvent((event) => {
      expect(event.type).toBe('add');
      expect(event.watchFolderId).toBe('f1');
      expect(event.extension).toBe('.md');
      done();
    });

    svc.startFolder(folder);

    // Wait for watcher ready then create file
    setTimeout(() => {
      fs.writeFileSync(path.join(tmpDir, 'test.md'), '# hello');
    }, 300);
  }, 10000);

  it('pauses and resumes', () => {
    const folder = {
      id: 'f2',
      path: tmpDir,
      syncMode: 'MirrorDocument' as const,
      enabled: true,
      ignorePatterns: [],
      debounceMs: 100,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    svc.startFolder(folder);
    svc.pauseFolder('f2');
    expect(svc.isPaused('f2')).toBe(true);
    svc.resumeFolder('f2');
    expect(svc.isPaused('f2')).toBe(false);
  });

  it('ignores unsupported extensions', (done) => {
    const folder = {
      id: 'f3',
      path: tmpDir,
      syncMode: 'MirrorDocument' as const,
      enabled: true,
      ignorePatterns: [],
      debounceMs: 100,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    let called = false;
    svc.onFileEvent(() => { called = true; });
    svc.startFolder(folder);

    setTimeout(() => {
      fs.writeFileSync(path.join(tmpDir, 'test.xyz'), 'ignored');
      setTimeout(() => {
        expect(called).toBe(false);
        done();
      }, 500);
    }, 300);
  }, 10000);
});
