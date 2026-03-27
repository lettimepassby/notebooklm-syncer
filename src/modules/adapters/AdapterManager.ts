import type { SyncAdapter } from './SyncAdapter';
import type { AdapterHealth, AdapterType } from '../../shared/types/index';
import { LogService } from '../logging/LogService';
import { app } from 'electron';
import path from 'path';
import { spawn } from 'child_process';

/**
 * AdapterManager: registry for all sync adapters.
 * Supports registration, active-adapter switching, health checks, and fallback.
 */
export class AdapterManager {
  private static instance: AdapterManager;
  private adapters: Map<AdapterType, SyncAdapter> = new Map();
  private activeType: AdapterType = 'Mock';
  private readonly CTX = 'AdapterManager';
  private readonly npmInstallPattern = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;

  private constructor() {}

  static getInstance(): AdapterManager {
    if (!AdapterManager.instance) AdapterManager.instance = new AdapterManager();
    return AdapterManager.instance;
  }

  register(adapter: SyncAdapter): void {
    this.adapters.set(adapter.type, adapter);
    LogService.getInstance().info(`Adapter registered: ${adapter.type}`, this.CTX);
  }

  async installAndRegister(packageName: string, exportName?: string): Promise<AdapterType> {
    const trimmed = packageName.trim();
    if (!trimmed || !this.npmInstallPattern.test(trimmed)) {
      throw new Error('Invalid npm package name');
    }
    if (app.isPackaged) {
      throw new Error('Auto install is only available in development mode');
    }

    await this.installPackage(trimmed);

    const loaded = await this.loadAdapterFromPackage(trimmed, exportName);
    this.register(loaded);
    return loaded.type;
  }

  setActive(type: AdapterType): void {
    if (!this.adapters.has(type))
      throw new Error(`Adapter not registered: ${type}`);
    this.activeType = type;
    LogService.getInstance().info(`Active adapter set to: ${type}`, this.CTX);
  }

  getActive(): SyncAdapter {
    const adapter = this.adapters.get(this.activeType);
    if (!adapter) throw new Error(`No active adapter: ${this.activeType}`);
    return adapter;
  }

  getActiveType(): AdapterType {
    return this.activeType;
  }

  getAdapter(type: AdapterType): SyncAdapter | undefined {
    return this.adapters.get(type);
  }

  getAllTypes(): AdapterType[] {
    return Array.from(this.adapters.keys());
  }

  async healthCheckAll(): Promise<Record<AdapterType, AdapterHealth>> {
    const results: Record<string, AdapterHealth> = {};
    for (const [type, adapter] of this.adapters) {
      try {
        results[type] = await adapter.healthCheck();
      } catch {
        results[type] = 'unavailable';
      }
    }
    return results as Record<AdapterType, AdapterHealth>;
  }

  async healthCheckActive(): Promise<AdapterHealth> {
    try {
      return await this.getActive().healthCheck();
    } catch {
      return 'unavailable';
    }
  }

  /**
   * Try active adapter; on failure, fall back to Mock if available.
   * Returns which adapter was actually used.
   */
  async getHealthyAdapter(): Promise<{ adapter: SyncAdapter; fallback: boolean }> {
    const health = await this.healthCheckActive();
    if (health === 'healthy' || health === 'degraded') {
      return { adapter: this.getActive(), fallback: false };
    }
    const mock = this.adapters.get('Mock');
    if (mock) {
      LogService.getInstance().warning(
        `Active adapter ${this.activeType} unavailable, falling back to Mock`,
        this.CTX
      );
      return { adapter: mock, fallback: true };
    }
    throw new Error('No healthy adapter available');
  }

  private async installPackage(packageName: string): Promise<void> {
    const cwd = app.getAppPath();
    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

    await new Promise<void>((resolve, reject) => {
      const child = spawn(npmCommand, ['install', packageName, '--save', '--ignore-scripts'], {
        cwd,
        stdio: 'pipe',
      });

      let stderr = '';
      child.stderr.on('data', (buf) => {
        stderr += buf.toString();
      });

      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0) {
          LogService.getInstance().info(`Adapter package installed: ${packageName}`, this.CTX);
          resolve();
          return;
        }
        reject(new Error(stderr || `npm install failed with exit code ${code ?? -1}`));
      });
    });
  }

  private async loadAdapterFromPackage(packageName: string, exportName?: string): Promise<SyncAdapter> {
    const modulePath = this.resolveInstalledModulePath(packageName);
    delete require.cache[modulePath];

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(modulePath) as Record<string, unknown>;
    const candidate = exportName ? mod[exportName] : mod.default ?? mod.Adapter ?? mod.adapter;
    if (!candidate) {
      throw new Error(
        `No adapter export found in ${packageName}. Expected default export or export name.`
      );
    }

    const instance = this.instantiate(candidate);
    this.assertIsAdapter(instance);
    return instance;
  }

  private resolveInstalledModulePath(packageName: string): string {
    const searchPaths = [
      path.join(app.getAppPath(), 'node_modules'),
      path.join(process.cwd(), 'node_modules'),
    ];
    try {
      return require.resolve(packageName, { paths: searchPaths });
    } catch {
      return require.resolve(packageName);
    }
  }

  private instantiate(candidate: unknown): unknown {
    if (typeof candidate === 'function') {
      return new (candidate as new () => unknown)();
    }
    return candidate;
  }

  private assertIsAdapter(value: unknown): asserts value is SyncAdapter {
    const maybe = value as Partial<SyncAdapter>;
    if (
      !maybe ||
      typeof maybe.type !== 'string' ||
      typeof maybe.healthCheck !== 'function' ||
      typeof maybe.handleEvent !== 'function' ||
      typeof maybe.fullSync !== 'function'
    ) {
      throw new Error('Loaded module is not a valid SyncAdapter implementation');
    }
  }
}
