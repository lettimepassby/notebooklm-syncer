import { safeStorage } from 'electron';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DatabaseService } from '../storage/DatabaseService';
import { LogService } from '../logging/LogService';
import type { AdapterType } from '../../shared/types/index';

export interface CredentialsMeta {
  adapterType: AdapterType;
  hasCookie: boolean;
  hasToken: boolean;
  validatedAt?: number;
  updatedAt: number;
}

/**
 * CredentialsService: encrypts secrets with Electron safeStorage (OS-backed).
 * Encrypted blobs stored as files in userData. Metadata only in SQLite.
 * NEVER logs sensitive values.
 */
export class CredentialsService {
  private static instance: CredentialsService;
  private readonly CTX = 'CredentialsService';
  private credsDir!: string;

  private constructor() {}

  static getInstance(): CredentialsService {
    if (!CredentialsService.instance)
      CredentialsService.instance = new CredentialsService();
    return CredentialsService.instance;
  }

  init(): void {
    this.credsDir = path.join(app.getPath('userData'), 'credentials');
    if (!fs.existsSync(this.credsDir))
      fs.mkdirSync(this.credsDir, { recursive: true });
  }

  setCredential(adapterType: AdapterType, key: string, value: string): void {
    this.ensureInit();
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(value);
      fs.writeFileSync(this.credPath(adapterType, key), encrypted);
    } else {
      // Fallback: base64 (not secure, but keeps the app functional)
      fs.writeFileSync(
        this.credPath(adapterType, key),
        Buffer.from(value, 'utf8').toString('base64')
      );
    }
    this.updateMeta(adapterType, key, false);
    LogService.getInstance().info(`Credential set for ${adapterType}:${key}`, this.CTX);
  }

  getCredential(adapterType: AdapterType, key: string): string | null {
    this.ensureInit();
    const p = this.credPath(adapterType, key);
    if (!fs.existsSync(p)) return null;
    try {
      const buf = fs.readFileSync(p);
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(buf);
      } else {
        return Buffer.from(buf.toString(), 'base64').toString('utf8');
      }
    } catch {
      LogService.getInstance().error(`Failed to decrypt credential ${adapterType}:${key}`, this.CTX);
      return null;
    }
  }

  deleteCredential(adapterType: AdapterType, key: string): void {
    this.ensureInit();
    const p = this.credPath(adapterType, key);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    this.updateMeta(adapterType, key, true);
    LogService.getInstance().info(`Credential deleted for ${adapterType}:${key}`, this.CTX);
  }

  deleteAllForAdapter(adapterType: AdapterType): void {
    for (const key of ['cookie', 'token', 'serviceAccountJson']) {
      try { this.deleteCredential(adapterType, key); } catch { /* ignore */ }
    }
  }

  getMetaAll(): CredentialsMeta[] {
    const rows = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM adapter_credentials_meta')
      .all() as Record<string, unknown>[];
    return rows.map(this.rowToMeta);
  }

  getMetaForAdapter(adapterType: AdapterType): CredentialsMeta | undefined {
    const row = DatabaseService.getInstance()
      .getDb()
      .prepare('SELECT * FROM adapter_credentials_meta WHERE adapter_type = ?')
      .get(adapterType) as Record<string, unknown> | undefined;
    return row ? this.rowToMeta(row) : undefined;
  }

  markValidated(adapterType: AdapterType): void {
    DatabaseService.getInstance()
      .getDb()
      .prepare('UPDATE adapter_credentials_meta SET validated_at=?, updated_at=? WHERE adapter_type=?')
      .run(Date.now(), Date.now(), adapterType);
  }

  private credPath(adapterType: AdapterType, key: string): string {
    return path.join(this.credsDir, `${adapterType}_${key}.enc`);
  }

  private ensureInit(): void {
    if (!this.credsDir) this.init();
  }

  private updateMeta(adapterType: AdapterType, key: string, deleted: boolean): void {
    const db = DatabaseService.getInstance().getDb();
    const existing = db
      .prepare('SELECT * FROM adapter_credentials_meta WHERE adapter_type=?')
      .get(adapterType) as Record<string, unknown> | undefined;
    const now = Date.now();
    if (!existing) {
      db.prepare(
        'INSERT INTO adapter_credentials_meta (adapter_type, has_cookie, has_token, updated_at) VALUES (?,?,?,?)'
      ).run(adapterType, key === 'cookie' ? 1 : 0, key === 'token' ? 1 : 0, now);
    } else {
      if (key === 'cookie') {
        db.prepare('UPDATE adapter_credentials_meta SET has_cookie=?, updated_at=? WHERE adapter_type=?')
          .run(deleted ? 0 : 1, now, adapterType);
      } else if (key === 'token') {
        db.prepare('UPDATE adapter_credentials_meta SET has_token=?, updated_at=? WHERE adapter_type=?')
          .run(deleted ? 0 : 1, now, adapterType);
      }
    }
  }

  private rowToMeta(row: Record<string, unknown>): CredentialsMeta {
    return {
      adapterType: row['adapter_type'] as AdapterType,
      hasCookie: (row['has_cookie'] as number) === 1,
      hasToken: (row['has_token'] as number) === 1,
      validatedAt: (row['validated_at'] as number | null) ?? undefined,
      updatedAt: row['updated_at'] as number,
    };
  }
}
