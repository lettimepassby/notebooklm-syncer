import { FileSnapshotService } from '../../src/modules/watcher/FileSnapshotService';
import { DatabaseService } from '../../src/modules/storage/DatabaseService';
import path from 'path';
import os from 'os';
import fs from 'fs';

// Mock electron app
jest.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), isPackaged: false },
}));

describe('FileSnapshotService', () => {
  let svc: FileSnapshotService;
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-test-'));
    dbPath = path.join(tmpDir, 'test.db');

    // Reset singletons
    (DatabaseService as unknown as { instance: undefined }).instance = undefined;
    (FileSnapshotService as unknown as { instance: undefined }).instance = undefined;

    DatabaseService.getInstance().init(dbPath);
    svc = FileSnapshotService.getInstance();
  });

  afterEach(() => {
    DatabaseService.getInstance().close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns undefined for unknown file', () => {
    expect(svc.getSnapshot('/nonexistent/file.md')).toBeUndefined();
  });

  it('creates snapshot on upsert', async () => {
    const filePath = path.join(tmpDir, 'note.md');
    fs.writeFileSync(filePath, '# Hello');

    const snap = await svc.upsertSnapshot('folder1', filePath, tmpDir);
    expect(snap.contentHash).toBeTruthy();
    expect(snap.fileSize).toBeGreaterThan(0);
    expect(snap.watchFolderId).toBe('folder1');
  });

  it('detects changed content', async () => {
    const filePath = path.join(tmpDir, 'note.md');
    fs.writeFileSync(filePath, 'v1');
    await svc.upsertSnapshot('folder1', filePath, tmpDir);

    // Simulate mtime advance by modifying file
    fs.writeFileSync(filePath, 'v2 changed content');
    // Force mtime to be different
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(filePath, future, future);

    const changed = await svc.hasChanged('folder1', filePath, tmpDir);
    expect(changed).toBe(true);
  });

  it('reports unchanged for same content', async () => {
    const filePath = path.join(tmpDir, 'same.md');
    fs.writeFileSync(filePath, 'same content');
    await svc.upsertSnapshot('folder1', filePath, tmpDir);

    const changed = await svc.hasChanged('folder1', filePath, tmpDir);
    // Same mtime -> not changed
    expect(changed).toBe(false);
  });

  it('deletes snapshot', async () => {
    const filePath = path.join(tmpDir, 'del.md');
    fs.writeFileSync(filePath, 'to delete');
    await svc.upsertSnapshot('folder1', filePath, tmpDir);
    svc.deleteSnapshot(filePath);
    expect(svc.getSnapshot(filePath)).toBeUndefined();
  });
});
