import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';
import axios from 'axios';
import { DatabaseService } from '../modules/storage/DatabaseService';
import { LogService } from '../modules/logging/LogService';
import { SettingsService } from '../modules/settings/SettingsService';
import { WatchService } from '../modules/watcher/WatchService';
import { SyncQueueService } from '../modules/sync/SyncQueueService';
import { AdapterManager } from '../modules/adapters/AdapterManager';
import { MockAdapter } from '../modules/adapters/MockAdapter';
import { GoogleDocsBridgeAdapter } from '../modules/google/GoogleDocsBridgeAdapter';
import { TrayService } from '../modules/tray/TrayService';
import { CredentialsService } from '../modules/security/CredentialsService';
import { IPC } from '../shared/types/index';
import type { WatchFolder } from '../shared/types/index';

let mainWindow: BrowserWindow | null = null;

async function loginGoogleDriveAndSaveToken(
  parent: BrowserWindow | null
): Promise<{ email?: string; expiresAt?: number }> {
  const creds = CredentialsService.getInstance();
  const clientId = creds.getCredential('GoogleDocsBridge', 'driveClientId')?.trim();
  const clientSecret = creds.getCredential('GoogleDocsBridge', 'driveClientSecret')?.trim();
  const redirectUri = creds.getCredential('GoogleDocsBridge', 'driveRedirectUri')?.trim() || 'http://127.0.0.1/oauth2/callback';

  if (!clientId || !clientSecret) {
    throw new Error('请先在设置中填写 Google OAuth Client ID 和 Client Secret。');
  }

  return new Promise((resolve, reject) => {
    const state = `nls-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile https://www.googleapis.com/auth/drive.file');
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent');
    authUrl.searchParams.set('state', state);

    const win = new BrowserWindow({
      width: 980,
      height: 760,
      parent: parent ?? undefined,
      modal: false,
      autoHideMenuBar: true,
      title: 'Google Drive 授权登录',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    let settled = false;
    let authCodeHandled = false;
    let authCodeExchanging = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    const isOAuthCallbackUrl = (targetUrl: string): boolean => {
      try {
        const u = new URL(targetUrl);
        const expected = new URL(redirectUri);
        const samePath = u.pathname === expected.pathname;
        const hostAllowed = u.hostname === expected.hostname || u.hostname === '127.0.0.1' || u.hostname === 'localhost';
        const protocolAllowed = u.protocol === expected.protocol || u.protocol === 'http:' || u.protocol === 'https:';
        return samePath && hostAllowed && protocolAllowed;
      } catch {
        return false;
      }
    };

    const parseAuthCode = async (targetUrl: string): Promise<boolean> => {
      if (!isOAuthCallbackUrl(targetUrl)) return false;
      if (settled || authCodeHandled || authCodeExchanging) return true;
      authCodeExchanging = true;
      try {
        const parsed = new URL(targetUrl);
        const callbackRedirectUri = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
        const code = parsed.searchParams.get('code');
        const returnState = parsed.searchParams.get('state');
        const oauthError = parsed.searchParams.get('error');

        if (oauthError) {
          throw new Error(`授权失败：${oauthError}`);
        }
        if (!code) {
          throw new Error('未收到授权码（code）。');
        }
        if (returnState !== state) {
          throw new Error('OAuth state 校验失败。');
        }

        const redirectCandidates: string[] = [];
        const pushCandidate = (value: string | undefined) => {
          const v = value?.trim();
          if (!v) return;
          if (!redirectCandidates.includes(v)) redirectCandidates.push(v);
        };

        // 1) Always try the configured redirect first (the one used in auth URL).
        pushCandidate(redirectUri);
        // 2) Then try the callback URL observed in Electron.
        pushCandidate(callbackRedirectUri);
        // 3) For localhost callbacks, also try http variant to avoid https upgrade mismatch.
        if ((parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') && parsed.protocol === 'https:') {
          pushCandidate(`http://${parsed.host}${parsed.pathname}`);
        }

        let tokenResp: { data: unknown } | null = null;
        let lastOauthErr: string | null = null;

        for (const candidate of redirectCandidates) {
          try {
            const resp = await axios.post(
              'https://oauth2.googleapis.com/token',
              new URLSearchParams({
                code,
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: candidate,
                grant_type: 'authorization_code',
              }).toString(),
              {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: 30000,
              }
            );
            tokenResp = resp;
            break;
          } catch (error) {
            if (!axios.isAxiosError(error)) throw error;
            const errData = error.response?.data;
            const serialized = typeof errData === 'object'
              ? JSON.stringify(errData)
              : String(errData ?? error.message);
            lastOauthErr = serialized;

            const errName = (errData as { error?: string } | undefined)?.error;
            if (errName !== 'redirect_uri_mismatch' && errName !== 'invalid_grant') {
              throw error;
            }
          }
        }

        if (!tokenResp) {
          throw new Error(`Google OAuth 换取 Token 失败：${lastOauthErr ?? '未知错误'}`);
        }

        const tokenData = tokenResp.data as {
          access_token: string;
          refresh_token?: string;
          expires_in?: number;
          id_token?: string;
        };
        const accessToken = tokenData.access_token?.trim();
        if (!accessToken) {
          throw new Error('授权响应中缺少 access_token。');
        }

        creds.setCredential('GoogleDocsBridge', 'token', accessToken);
        if (tokenData.refresh_token?.trim()) {
          creds.setCredential('GoogleDocsBridge', 'refreshToken', tokenData.refresh_token.trim());
        }
        const expiresAt = Date.now() + Math.max(30, tokenData.expires_in ?? 3600) * 1000;
        creds.setCredential('GoogleDocsBridge', 'tokenExpiryAt', String(expiresAt));
        authCodeHandled = true;

        let email: string | undefined;
        try {
          const userResp = await axios.get('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` },
            timeout: 10000,
          });
          email = (userResp.data as { email?: string }).email;
        } catch {
          email = undefined;
        }

        settle(() => resolve({ email, expiresAt }));
      } catch (error) {
        if (axios.isAxiosError(error)) {
          const detail = typeof error.response?.data === 'object'
            ? JSON.stringify(error.response?.data)
            : String(error.response?.data ?? error.message);
          settle(() => reject(new Error(`Google OAuth 换取 Token 失败：${detail}`)));
        } else {
          const err = error instanceof Error ? error : new Error(String(error));
          settle(() => reject(err));
        }
      } finally {
        authCodeExchanging = false;
        if (!win.isDestroyed()) win.close();
      }
      return true;
    };

    win.webContents.on('will-redirect', (event, url) => {
      void (async () => {
        if (await parseAuthCode(url)) {
          event.preventDefault();
        }
      })();
    });

    win.webContents.on('will-navigate', (event, url) => {
      void (async () => {
        if (await parseAuthCode(url)) {
          event.preventDefault();
        }
      })();
    });

    win.webContents.on('did-fail-load', (_event, _errorCode, _errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      void parseAuthCode(validatedURL);
    });

    win.once('closed', () => {
      settle(() => reject(new Error('授权窗口已关闭，未完成登录。')));
    });

    win.loadURL(authUrl.toString()).catch((error) => {
      const err = error instanceof Error ? error : new Error(String(error));
      settle(() => reject(err));
      if (!win.isDestroyed()) win.close();
    });
  });
}

// Keep rendering defaults stable; overly aggressive GPU switches can cause black screens.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-features', 'RendererCodeIntegrity');

function createWindow(): BrowserWindow {
  const preloadPath = path.join(__dirname, '../preload/index.js');
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
    titleBarStyle: 'hiddenInset',
    show: false,
    backgroundColor: '#0f1117',
  });

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });

  const rendererHtmlPath = path.join(__dirname, '../../renderer/index.html');
  const devServerUrl = process.env.ELECTRON_RENDERER_URL ?? 'http://localhost:5173';

  const showDiagnosticPage = async (reason: string) => {
    const html = `<!doctype html><html><body style="background:#0f1117;color:#e6edf3;font-family:system-ui;padding:24px;">
      <h2>NotebookLM Syncer 加载失败</h2>
      <p>${reason}</p>
      <p>请先执行：<code>npm run build:renderer</code>，或使用 <code>npm run dev</code>。</p>
    </body></html>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  };

  if (!app.isPackaged) {
    win.loadURL(devServerUrl)
      .catch(async () => {
        try {
          await win.loadFile(rendererHtmlPath);
        } catch {
          await showDiagnosticPage('无法连接开发服务器，且本地渲染文件不存在或加载失败。');
        }
      });
  } else {
    win.loadFile(rendererHtmlPath).catch(async () => {
      await showDiagnosticPage('生产模式下渲染文件加载失败。');
    });
  }

  win.webContents.on('did-fail-load', async (_e, code, desc) => {
    if (app.isPackaged) return;
    try {
      await win.loadFile(rendererHtmlPath);
    } catch {
      await showDiagnosticPage(`did-fail-load: ${code} ${desc}`);
    }
  });

  win.webContents.on('render-process-gone', async (_e, details) => {
    LogService.getInstance().error('Renderer process gone', 'Main', new Error(details.reason));
    const html = `<!doctype html><html><body style="background:#0f1117;color:#e6edf3;font-family:system-ui;padding:24px;">
      <h2>渲染进程崩溃</h2><p>原因：${details.reason}</p>
      <p>请执行：npm run build:main && npm run build:renderer，然后重启。</p>
    </body></html>`;
    if (!win.isDestroyed()) {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    }
  });

  win.webContents.on('preload-error', (_event, preloadPathValue, error) => {
    LogService.getInstance().error(
      `Preload failed: ${preloadPathValue}`,
      'Main',
      error instanceof Error ? error : new Error(String(error))
    );
  });

  // Last-resort fallback to avoid an invisible window if ready-to-show is delayed.
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  }, 3000);

  win.on('close', (e) => {
    const settings = SettingsService.getInstance().getSettings();
    if (settings.minimizeToTray) {
      e.preventDefault();
      win.hide();
    }
  });

  return win;
}

function initServices(): void {
  DatabaseService.getInstance().init();
  CredentialsService.getInstance().init();

  const log = LogService.getInstance();
  const settings = SettingsService.getInstance().getSettings();
  log.init(settings.logLevel);
  log.info('Application starting', 'Main');

  const adapterManager = AdapterManager.getInstance();
  adapterManager.register(new MockAdapter());
  adapterManager.register(new GoogleDocsBridgeAdapter());
  const preferredAdapter = settings.activeAdapterType;
  adapterManager.setActive(preferredAdapter);

  const syncQueue = SyncQueueService.getInstance();
  syncQueue.setMaxAttempts(settings.maxRetries);
  syncQueue.recoverInterruptedJobs();
  syncQueue.onProgress((job) => {
    mainWindow?.webContents.send(IPC.SYNC_PROGRESS, job);
  });

  const watcher = WatchService.getInstance();
  watcher.onFileEvent((event) => {
    const folder = SettingsService.getInstance().getFolderById(event.watchFolderId);
    if (!folder || !folder.enabled) return;
    syncQueue.enqueue(event, folder);
    mainWindow?.webContents.send(IPC.WATCH_EVENT, event);
  });

  log.addListener((entry) => {
    mainWindow?.webContents.send(IPC.LOG_ENTRY, entry);
  });

  const folders = SettingsService.getInstance().getFolders();
  for (const folder of folders) {
    if (folder.enabled) watcher.startFolder(folder);
  }
  log.info(`Started watchers for ${folders.filter((f) => f.enabled).length} folders`, 'Main');
}

function registerIpcHandlers(): void {
  const log = LogService.getInstance();
  const settings = SettingsService.getInstance();
  const watcher = WatchService.getInstance();
  const syncQueue = SyncQueueService.getInstance();
  const adapterManager = AdapterManager.getInstance();
  const creds = CredentialsService.getInstance();

  ipcMain.handle(IPC.WATCH_STATUS, () => watcher.getStatus());
  ipcMain.handle(IPC.WATCH_PAUSE, () => {
    watcher.pauseAll();
    return true;
  });
  ipcMain.handle(IPC.WATCH_RESUME, () => {
    watcher.resumeAll();
    return true;
  });

  ipcMain.handle(IPC.FOLDERS_GET, () => settings.getFolders());

  ipcMain.handle(
    IPC.FOLDERS_ADD,
    async (_e, data: Omit<WatchFolder, 'id' | 'createdAt' | 'updatedAt'>) => {
      const folder = settings.addFolder(data);
      if (folder.enabled) watcher.startFolder(folder);
      return folder;
    }
  );

  ipcMain.handle(IPC.FOLDERS_UPDATE, async (_e, id: string, data: Partial<WatchFolder>) => {
    settings.updateFolder(id, data);
    const updated = settings.getFolderById(id);
    if (updated) {
      watcher.stopFolder(id);
      if (updated.enabled) watcher.startFolder(updated);
    }
    return updated;
  });

  ipcMain.handle(IPC.FOLDERS_REMOVE, async (_e, id: string) => {
    watcher.stopFolder(id);
    settings.removeFolder(id);
    return true;
  });

  ipcMain.handle(IPC.FOLDER_PICK_DIALOG, async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle(IPC.SYNC_JOBS_GET, () => syncQueue.getRecentJobs(50));
  ipcMain.handle(IPC.SYNC_CANCEL, (_e, jobId: string) => syncQueue.cancelJob(jobId));
  ipcMain.handle(IPC.SYNC_DELETE, (_e, jobId: string) => syncQueue.deleteJob(jobId));
  ipcMain.handle(IPC.SYNC_RETRY_FAILED, (_e, jobId?: string) => syncQueue.retryFailedJobs(jobId));

  ipcMain.handle(IPC.SYNC_TRIGGER_FULL, async (_e, folderId: string) => {
    const folder = settings.getFolderById(folderId);
    if (!folder) throw new Error('Folder not found: ' + folderId);

    const mapping = settings.getMappings().find((m) => m.watchFolderId === folderId);
    const effectiveFolder = {
      ...folder,
      notebookId: folder.notebookId ?? mapping?.notebookId,
      syncMode: mapping?.syncMode ?? folder.syncMode,
    };
    if (!effectiveFolder.notebookId) {
      throw new Error('Notebook mapping missing for folder: ' + folder.path);
    }

    const { adapter } = await adapterManager.getHealthyAdapter();
    await adapter.fullSync(effectiveFolder);
    return true;
  });

  ipcMain.handle(IPC.SETTINGS_GET, () => settings.getSettings());

  ipcMain.handle(IPC.SETTINGS_UPDATE, (_e, data) => {
    settings.updateSettings(data);
    const updated = settings.getSettings();
    log.setMinLevel(updated.logLevel);
    syncQueue.setMaxAttempts(updated.maxRetries);
    return updated;
  });

  ipcMain.handle(IPC.CREDS_SET, (_e, adapterType, key, value) => {
    creds.setCredential(adapterType, key, value);
    return true;
  });

  ipcMain.handle(IPC.CREDS_GET_META, () => creds.getMetaAll());

  ipcMain.handle(IPC.CREDS_DELETE, (_e, adapterType, key) => {
    creds.deleteCredential(adapterType, key);
    return true;
  });

  ipcMain.handle(IPC.CREDS_LOGIN_GOOGLE_DRIVE, async () => {
    return loginGoogleDriveAndSaveToken(mainWindow);
  });

  ipcMain.handle(IPC.ADAPTER_GET_ALL, () => adapterManager.getAllTypes());

  ipcMain.handle(IPC.ADAPTER_SET_ACTIVE, (_e, type) => {
    adapterManager.setActive(type);
    settings.updateSettings({ activeAdapterType: type });
    return true;
  });

  ipcMain.handle(IPC.ADAPTER_HEALTH_CHECK, () => adapterManager.healthCheckAll());

  ipcMain.handle(IPC.ADAPTER_INSTALL, async (_e, packageName: string, exportName?: string) => {
    const type = await adapterManager.installAndRegister(packageName, exportName);
    return { type, all: adapterManager.getAllTypes() };
  });

  ipcMain.handle(IPC.NOTEBOOKS_MAPPINGS_GET, () => settings.getMappings());
  ipcMain.handle(IPC.NOTEBOOKS_MAPPINGS_SET, (_e, data) => settings.upsertMapping(data));

  ipcMain.handle(IPC.LOGS_GET, (_e, limit, level) => log.getLogs(limit, level));
  ipcMain.handle(IPC.LOGS_CLEAR, () => {
    log.clearOldLogs(0);
    return true;
  });

  ipcMain.handle(IPC.APP_VERSION, () => app.getVersion());
  ipcMain.handle(IPC.APP_QUIT, () => app.quit());
}

app.whenReady().then(() => {
  try {
    app.setPath('sessionData', path.join(app.getPath('userData'), 'session-data'));
  } catch {
    // ignore
  }

  initServices();
  mainWindow = createWindow();
  TrayService.getInstance().init(mainWindow);
  registerIpcHandlers();

  const settings = SettingsService.getInstance().getSettings();
  app.setLoginItemSettings({ openAtLogin: settings.autoStart });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    } else {
      mainWindow?.show();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  WatchService.getInstance().stopAll();
  DatabaseService.getInstance().close();
  TrayService.getInstance().destroy();
});
