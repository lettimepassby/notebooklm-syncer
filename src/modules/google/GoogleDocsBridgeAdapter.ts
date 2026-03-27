import type { SyncAdapter } from '../adapters/SyncAdapter';
import type { AdapterHealth, AdapterType, FileEvent, WatchFolder } from '../../shared/types/index';
import { LogService } from '../logging/LogService';
import { CredentialsService } from '../security/CredentialsService';
import { NotebookLMWebImportService } from '../notebooklm/NotebookLMWebImportService';
import axios, { AxiosError, AxiosInstance, AxiosRequestConfig } from 'axios';
import fs from 'fs';
import path from 'path';

/**
 * GoogleDocsBridgeAdapter: uploads files directly to Google Drive API.
 *
 * Required credential:
 * - adapter: GoogleDocsBridge, key: token (OAuth2 access token)
 *
 * Optional credential:
 * - adapter: GoogleDocsBridge, key: driveFolderId (parent folder in Drive)
 * - adapter: GoogleDocsBridge, key: refreshToken
 * - adapter: GoogleDocsBridge, key: driveClientId
 * - adapter: GoogleDocsBridge, key: driveClientSecret
 * - adapter: GoogleDocsBridge, key: tokenExpiryAt (epoch ms)
 *
 * Optional env fallback:
 * - GOOGLE_DRIVE_FOLDER_ID
 */
export class GoogleDocsBridgeAdapter implements SyncAdapter {
  readonly type: AdapterType = 'GoogleDocsBridge';
  private readonly CTX = 'GoogleDocsBridgeAdapter';
  private readonly creds = CredentialsService.getInstance();
  private readonly notebookLMWebImport = NotebookLMWebImportService.getInstance();
  private readonly drive: AxiosInstance = axios.create({
    baseURL: 'https://www.googleapis.com/drive/v3',
    timeout: 30000,
  });
  private readonly upload: AxiosInstance = axios.create({
    baseURL: 'https://www.googleapis.com/upload/drive/v3',
    timeout: 120000,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });

  async healthCheck(): Promise<AdapterHealth> {
    try {
      const token = await this.getValidAccessToken();
      if (!token) return 'degraded';

      // Step 1: validate token itself (auth layer).
      await axios.get('https://www.googleapis.com/oauth2/v3/tokeninfo', {
        params: { access_token: token },
        timeout: 10000,
      });

      // Step 2: minimal Drive probe.
      try {
        await this.driveRequest(token, {
          method: 'GET',
          url: '/files',
          params: {
            pageSize: 1,
            fields: 'files(id)',
            includeItemsFromAllDrives: true,
            supportsAllDrives: true,
          },
        });
        return 'healthy';
      } catch (driveError) {
        const reason = this.errorReason(driveError);
        LogService.getInstance().warning(
          `Google Drive health check degraded: ${reason}`,
          this.CTX
        );
        return 'degraded';
      }
    } catch (error) {
      const reason = this.errorReason(error);
      LogService.getInstance().warning(`Google Drive health check failed: ${reason}`, this.CTX);
      return 'unavailable';
    }
  }

  async handleEvent(event: FileEvent, folder: WatchFolder): Promise<void> {
    const token = await this.getValidAccessToken();
    if (!token) {
      throw new Error('Google Drive Token 未配置，请在适配器设置中填写 Token。');
    }

    const normalizedRelPath = this.normalizeRelativePath(event.relativePath);

    if (event.type === 'unlink') {
      const deleted = await this.deleteByRelativePath(token, folder, normalizedRelPath);
      LogService.getInstance().info(`Drive delete ${deleted ? 'done' : 'skip'}: ${event.relativePath}`, this.CTX, {
        folderId: folder.id,
      });
      await this.trySyncNotebookLMSourceDelete(folder, normalizedRelPath);
      return;
    }

    if (!fs.existsSync(event.filePath)) {
      throw new Error(`Source file missing: ${event.filePath}`);
    }

    const uploaded = await this.upsertFile(token, folder, event.filePath, normalizedRelPath);
    LogService.getInstance().info(`Drive ${uploaded.created ? 'create' : 'update'}: ${event.relativePath}`, this.CTX, {
      fileId: uploaded.id,
    });
    await this.trySyncNotebookLMSourceUpsert(folder, normalizedRelPath, event.filePath);
  }

  async fullSync(folder: WatchFolder): Promise<void> {
    const token = await this.getValidAccessToken();
    if (!token) {
      throw new Error('Google Drive Token 未配置，请在适配器设置中填写 Token。');
    }

    const { glob } = await import('glob');
    const files = await glob('**/*', {
      cwd: folder.path,
      nodir: true,
      absolute: true,
      ignore: ['**/.git/**', '**/.obsidian/**', '**/node_modules/**'],
    });

    for (const src of files) {
      const rel = path.relative(folder.path, src);
      const normalizedRel = this.normalizeRelativePath(rel);
      await this.upsertFile(token, folder, src, normalizedRel);
      await this.trySyncNotebookLMSourceUpsert(folder, normalizedRel, src);
    }

    LogService.getInstance().info(
      `Drive fullSync complete: ${files.length} files`,
      this.CTX,
      { folderId: folder.id }
    );
  }

  private getAccessToken(): string | null {
    const raw = this.creds.getCredential('GoogleDocsBridge', 'token')?.trim();
    if (!raw) return null;
    return raw.replace(/^Bearer\s+/i, '');
  }

  private getTokenExpiryAt(): number | null {
    const raw = this.creds.getCredential('GoogleDocsBridge', 'tokenExpiryAt')?.trim();
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private async getValidAccessToken(): Promise<string | null> {
    const token = this.getAccessToken();
    if (!token) return null;

    const expiry = this.getTokenExpiryAt();
    if (!expiry || Date.now() < expiry - 60_000) {
      return token;
    }

    const refreshed = await this.refreshAccessToken();
    return refreshed ?? token;
  }

  private async refreshAccessToken(): Promise<string | null> {
    const refreshToken = this.creds.getCredential('GoogleDocsBridge', 'refreshToken')?.trim();
    const clientId = this.creds.getCredential('GoogleDocsBridge', 'driveClientId')?.trim();
    const clientSecret = this.creds.getCredential('GoogleDocsBridge', 'driveClientSecret')?.trim();
    if (!refreshToken || !clientId || !clientSecret) {
      return null;
    }

    try {
      const resp = await axios.post(
        'https://oauth2.googleapis.com/token',
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 30000,
        }
      );

      const data = resp.data as { access_token?: string; expires_in?: number };
      const nextToken = data.access_token?.trim();
      if (!nextToken) return null;

      this.creds.setCredential('GoogleDocsBridge', 'token', nextToken);
      const expiresAt = Date.now() + Math.max(30, data.expires_in ?? 3600) * 1000;
      this.creds.setCredential('GoogleDocsBridge', 'tokenExpiryAt', String(expiresAt));
      LogService.getInstance().info('Google Drive access token refreshed', this.CTX);
      return nextToken;
    } catch (error) {
      LogService.getInstance().warning('Google Drive token refresh failed', this.CTX, {
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  private authHeaders(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
    };
  }

  private async upsertFile(
    token: string,
    folder: WatchFolder,
    filePath: string,
    relativePath: string
  ): Promise<{ id: string; created: boolean }> {
    const normalizedRelPath = this.normalizeRelativePath(relativePath);
    const normalizedDir = path.posix.dirname(normalizedRelPath);
    const fileName = path.posix.basename(normalizedRelPath);
    const parentId = await this.ensureRemotePath(
      token,
      folder,
      normalizedDir === '.' ? '' : normalizedDir
    );
    const existing = await this.findFileByNameInParent(token, parentId, fileName);

    if (existing) {
      const mimeType = this.detectMimeType(filePath);
      const body = fs.readFileSync(filePath);
      await this.uploadRequest(token, {
        method: 'PATCH',
        url: `/files/${existing.id}`,
        data: body,
        headers: {
          'Content-Type': mimeType,
        },
        params: {
          uploadType: 'media',
          supportsAllDrives: true,
        },
      });

      const currentParent = existing.parents?.[0];
      if (currentParent && currentParent !== parentId) {
        await this.driveRequest(token, {
          method: 'PATCH',
          url: `/files/${existing.id}`,
          data: { name: fileName },
          params: {
            supportsAllDrives: true,
            addParents: parentId,
            removeParents: currentParent,
          },
        });
      }
      return { id: existing.id, created: false };
    }

    const id = await this.createMultipartFile(token, {
      name: fileName,
      parentId,
      relativePath: normalizedRelPath,
      watchFolderId: folder.id,
      sourcePath: filePath,
    });
    return { id, created: true };
  }

  private async deleteByRelativePath(token: string, folder: WatchFolder, relativePath: string): Promise<boolean> {
    const existing = await this.findByRelativePath(
      token,
      folder.id,
      this.normalizeRelativePath(relativePath)
    );
    if (!existing) return false;

    await this.driveRequest(token, {
      method: 'DELETE',
      url: `/files/${existing.id}`,
      params: { supportsAllDrives: true },
    });
    return true;
  }

  private async ensureRemotePath(token: string, folder: WatchFolder, relativeDir: string): Promise<string> {
    let parentId = this.getConfiguredParentId(folder);
    const rootName = this.safeName(folder.label?.trim() || path.basename(folder.path));

    parentId = await this.ensureFolder(token, parentId, rootName, {
      nls_watch_folder_id: folder.id,
      nls_root: '1',
    });

    const normalized = relativeDir && relativeDir !== '.'
      ? relativeDir.split(/[\\/]/g).filter(Boolean)
      : [];
    for (const segment of normalized) {
      parentId = await this.ensureFolder(token, parentId, this.safeName(segment));
    }
    return parentId;
  }

  private getConfiguredParentId(folder: WatchFolder): string | undefined {
    const fromFolder = folder.googleDocId?.trim();
    if (fromFolder) return fromFolder;

    const fromCred = this.creds.getCredential('GoogleDocsBridge', 'driveFolderId')?.trim();
    if (fromCred) return fromCred;

    const fromEnv = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim();
    return fromEnv && fromEnv.length > 0 ? fromEnv : undefined;
  }

  private async ensureFolder(
    token: string,
    parentId: string | undefined,
    name: string,
    appProperties?: Record<string, string>
  ): Promise<string> {
    const existing = await this.findFolderByName(token, parentId, name, appProperties);
    if (existing) return existing.id;

    const resp = await this.driveRequest<{ id: string }>(token, {
      method: 'POST',
      url: '/files',
      data: {
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: parentId ? [parentId] : undefined,
        appProperties,
      },
      params: {
        fields: 'id',
        supportsAllDrives: true,
      }
    });
    return resp.id;
  }

  private async findFolderByName(
    token: string,
    parentId: string | undefined,
    name: string,
    appProperties?: Record<string, string>
  ): Promise<{ id: string } | null> {
    const q = [
      'trashed=false',
      "mimeType='application/vnd.google-apps.folder'",
      `name='${this.escapeQ(name)}'`,
      `'${this.escapeQ(parentId ?? 'root')}' in parents`,
    ];

    if (appProperties) {
      for (const [key, value] of Object.entries(appProperties)) {
        q.push(`appProperties has { key='${this.escapeQ(key)}' and value='${this.escapeQ(value)}' }`);
      }
    }

    const resp = await this.driveRequest<{ files?: { id: string }[] }>(token, {
      method: 'GET',
      url: '/files',
      params: {
        q: q.join(' and '),
        fields: 'files(id)',
        pageSize: 1,
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
      },
    });
    const files = resp.files ?? [];
    return files[0] ?? null;
  }

  private async findByRelativePath(
    token: string,
    watchFolderId: string,
    relativePath: string
  ): Promise<{ id: string; parents?: string[] } | null> {
    const q = [
      'trashed=false',
      `appProperties has { key='nls_watch_folder_id' and value='${this.escapeQ(watchFolderId)}' }`,
      `appProperties has { key='nls_rel_path' and value='${this.escapeQ(relativePath)}' }`,
    ].join(' and ');

    const resp = await this.driveRequest<{ files?: { id: string; parents?: string[] }[] }>(token, {
      method: 'GET',
      url: '/files',
      params: {
        q,
        fields: 'files(id,parents)',
        pageSize: 1,
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
      },
    });
    const files = resp.files ?? [];
    return files[0] ?? null;
  }

  private async findFileByNameInParent(
    token: string,
    parentId: string,
    fileName: string
  ): Promise<{ id: string; parents?: string[] } | null> {
    const q = [
      'trashed=false',
      `name='${this.escapeQ(fileName)}'`,
      `'${this.escapeQ(parentId)}' in parents`,
      "mimeType!='application/vnd.google-apps.folder'",
    ].join(' and ');

    const resp = await this.driveRequest<{ files?: { id: string; parents?: string[] }[] }>(token, {
      method: 'GET',
      url: '/files',
      params: {
        q,
        fields: 'files(id,parents)',
        pageSize: 1,
        includeItemsFromAllDrives: true,
        supportsAllDrives: true,
      },
    });
    const files = resp.files ?? [];
    return files[0] ?? null;
  }

  private async createMultipartFile(
    token: string,
    payload: {
      name: string;
      parentId: string;
      relativePath: string;
      watchFolderId: string;
      sourcePath: string;
    }
  ): Promise<string> {
    const metadata = {
      name: payload.name,
      parents: [payload.parentId],
      appProperties: {
        nls_watch_folder_id: payload.watchFolderId,
        nls_rel_path: payload.relativePath,
      },
    };
    const mimeType = this.detectMimeType(payload.sourcePath);
    const binary = fs.readFileSync(payload.sourcePath);
    const boundary = `nls-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const p1 = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
    );
    const p2 = Buffer.from(`--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`);
    const p3 = Buffer.from(`\r\n--${boundary}--`);
    const body = Buffer.concat([p1, p2, binary, p3]);

    const resp = await this.uploadRequest<{ id: string }>(token, {
      method: 'POST',
      url: '/files',
      data: body,
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      params: {
        uploadType: 'multipart',
        fields: 'id',
        supportsAllDrives: true,
      },
    });
    return resp.id;
  }

  private async driveRequest<T>(token: string, config: AxiosRequestConfig): Promise<T> {
    return this.requestWithRefresh<T>(this.drive, token, config);
  }

  private async uploadRequest<T>(token: string, config: AxiosRequestConfig): Promise<T> {
    return this.requestWithRefresh<T>(this.upload, token, config);
  }

  private async requestWithRefresh<T>(
    client: AxiosInstance,
    token: string,
    config: AxiosRequestConfig
  ): Promise<T> {
    const merged: AxiosRequestConfig = {
      ...config,
      headers: {
        ...(config.headers ?? {}),
        ...this.authHeaders(token),
      },
    };

    try {
      const resp = await client.request<T>(merged);
      return resp.data;
    } catch (error) {
      const mapped = this.mapDriveConfigError(error);
      if (mapped) throw mapped;

      const mappedBadRequest = this.mapDriveBadRequestError(error);
      if (mappedBadRequest) throw mappedBadRequest;

      if (axios.isAxiosError(error) && error.response?.status && error.response.status >= 400) {
        const detail = this.errorReason(error);
        throw new Error(`Google Drive 请求失败(${error.response.status})：${detail}`);
      }

      const status = (error as AxiosError).response?.status;
      if (status !== 401) throw error;

      const nextToken = await this.refreshAccessToken();
      if (!nextToken) throw error;

      const retryResp = await client.request<T>({
        ...config,
        headers: {
          ...(config.headers ?? {}),
          ...this.authHeaders(nextToken),
        },
      });
      return retryResp.data;
    }
  }

  private mapDriveConfigError(error: unknown): Error | null {
    if (!axios.isAxiosError(error)) return null;

    const data = error.response?.data as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string }>;
        details?: Array<{
          reason?: string;
          metadata?: { activationUrl?: string };
        }>;
      };
    } | undefined;

    const apiError = data?.error;
    const reasons = [
      ...(apiError?.errors ?? []).map((e) => e.reason ?? ''),
      ...(apiError?.details ?? []).map((d) => d.reason ?? ''),
      apiError?.status ?? '',
    ];
    const isServiceDisabled = reasons.some((r) =>
      ['accessNotConfigured', 'SERVICE_DISABLED', 'PERMISSION_DENIED'].includes(r)
    ) || (apiError?.message ?? '').includes('has not been used in project');

    if (!isServiceDisabled) return null;

    const activationUrl = apiError?.details?.find((d) => d.metadata?.activationUrl)?.metadata?.activationUrl;
    const hint = activationUrl
      ? `请先在 Google Cloud Console 启用 Drive API：${activationUrl}`
      : '请先在 Google Cloud Console 为当前项目启用 Google Drive API。';

    return new Error(`Google Drive API 未启用或未授权（非重试错误）。${hint}`);
  }

  private mapDriveBadRequestError(error: unknown): Error | null {
    if (!axios.isAxiosError(error)) return null;
    if (error.response?.status !== 400) return null;

    const data = error.response?.data as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    } | undefined;

    const msg = data?.error?.message ?? '';
    const reason = data?.error?.errors?.[0]?.reason ?? '';
    const isQueryIssue =
      reason === 'invalid' ||
      msg.includes('Invalid Value') ||
      msg.includes('Invalid query') ||
      msg.includes('appProperties');

    if (!isQueryIssue) return null;
    return new Error(`Google Drive 查询参数非法（非重试错误）：${msg || '请检查文件路径与查询条件。'}`);
  }

  private detectMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    switch (ext) {
      case '.md':
      case '.txt':
        return 'text/plain; charset=utf-8';
      case '.html':
        return 'text/html; charset=utf-8';
      case '.pdf':
        return 'application/pdf';
      case '.docx':
        return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      case '.json':
        return 'application/json; charset=utf-8';
      default:
        return 'application/octet-stream';
    }
  }

  private safeName(input: string): string {
    return input.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').slice(0, 120) || 'folder';
  }

  private escapeQ(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  private normalizeRelativePath(input: string): string {
    return input.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  }

  private async trySyncNotebookLMSourceUpsert(
    folder: WatchFolder,
    relativePath: string,
    filePath: string
  ): Promise<void> {
    if (!folder.notebookId) return;
    if (!this.isTextLikeFile(filePath)) {
      LogService.getInstance().info(
        `NotebookLM source sync skipped (unsupported text type): ${relativePath}`,
        this.CTX
      );
      return;
    }

    try {
      await this.notebookLMWebImport.replaceLocalFileInNotebook(
        folder.notebookId,
        filePath,
        relativePath
      );
      LogService.getInstance().info(
        `NotebookLM source replaced via web automation: ${relativePath} -> notebook ${folder.notebookId}`,
        this.CTX
      );
    } catch (error) {
      LogService.getInstance().warning(
        `NotebookLM web import failed (Drive upload kept): ${relativePath} - ${this.errorReason(error)}`,
        this.CTX
      );
    }
  }

  private async trySyncNotebookLMSourceDelete(
    folder: WatchFolder,
    relativePath: string
  ): Promise<void> {
    if (!folder.notebookId) return;
    LogService.getInstance().info(
      `NotebookLM delete sync skipped (web automation currently supports import only): ${relativePath}`,
      this.CTX
    );
  }

  private isTextLikeFile(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return ['.md', '.txt', '.html', '.json', '.csv'].includes(ext);
  }

  private errorReason(error: unknown): string {
    if (axios.isAxiosError(error)) {
      const data = error.response?.data;
      if (typeof data === 'object' && data) {
        try {
          return JSON.stringify(data);
        } catch {
          // ignore JSON stringify failure
        }
      }
      return error.message;
    }
    return error instanceof Error ? error.message : String(error);
  }
}
