import { AdapterManager } from '../../src/modules/adapters/AdapterManager';
import { MockAdapter } from '../../src/modules/adapters/MockAdapter';
import { DatabaseService } from '../../src/modules/storage/DatabaseService';
import path from 'path';
import os from 'os';
import fs from 'fs';

jest.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), isPackaged: false },
}));

describe('AdapterManager', () => {
  let mgr: AdapterManager;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-test-'));
    (AdapterManager as unknown as { instance: undefined }).instance = undefined;
    (DatabaseService as unknown as { instance: undefined }).instance = undefined;
    DatabaseService.getInstance().init(path.join(tmpDir, 'test.db'));
    mgr = AdapterManager.getInstance();
    mgr.register(new MockAdapter());
  });

  afterEach(() => {
    DatabaseService.getInstance().close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers adapter', () => {
    expect(mgr.getAllTypes()).toContain('Mock');
  });

  it('sets active adapter', () => {
    mgr.setActive('Mock');
    expect(mgr.getActiveType()).toBe('Mock');
  });

  it('throws for unknown adapter', () => {
    expect(() => mgr.setActive('NotebookLMDirect')).toThrow();
  });

  it('mock adapter health check returns healthy', async () => {
    mgr.setActive('Mock');
    const health = await mgr.healthCheckActive();
    expect(health).toBe('healthy');
  });

  it('healthCheckAll returns record', async () => {
    const result = await mgr.healthCheckAll();
    expect(result['Mock']).toBe('healthy');
  });

  it('getHealthyAdapter returns mock without fallback', async () => {
    mgr.setActive('Mock');
    const { adapter, fallback } = await mgr.getHealthyAdapter();
    expect(adapter.type).toBe('Mock');
    expect(fallback).toBe(false);
  });
});
