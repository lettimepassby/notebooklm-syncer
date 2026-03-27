import type { SyncAdapter } from './SyncAdapter';
import type { AdapterHealth, AdapterType, FileEvent, WatchFolder } from '../../shared/types/index';
import { LogService } from '../logging/LogService';

/**
 * MockAdapter: no-op adapter for testing / safe fallback.
 * Logs every operation but performs no real network calls.
 */
export class MockAdapter implements SyncAdapter {
  readonly type: AdapterType = 'Mock';
  private readonly CTX = 'MockAdapter';

  async healthCheck(): Promise<AdapterHealth> {
    return 'healthy';
  }

  async handleEvent(event: FileEvent, folder: WatchFolder): Promise<void> {
    LogService.getInstance().info(
      `[MOCK] handleEvent: ${event.type} ${event.relativePath} (folder: ${folder.path})`,
      this.CTX
    );
    // Simulate async work
    await new Promise((r) => setTimeout(r, 200));
  }

  async fullSync(folder: WatchFolder): Promise<void> {
    LogService.getInstance().info(
      `[MOCK] fullSync: ${folder.path}`,
      this.CTX
    );
    await new Promise((r) => setTimeout(r, 500));
  }
}
