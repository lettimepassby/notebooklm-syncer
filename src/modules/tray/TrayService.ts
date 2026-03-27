import { app, Menu, Tray, nativeImage, BrowserWindow } from 'electron';
import path from 'path';
import { WatchService } from '../watcher/WatchService';
import { LogService } from '../logging/LogService';

/**
 * TrayService: system tray icon with quick actions.
 */
export class TrayService {
  private static instance: TrayService;
  private tray: Tray | null = null;
  private mainWindow: BrowserWindow | null = null;
  private readonly CTX = 'TrayService';
  private paused = false;

  private constructor() {}

  static getInstance(): TrayService {
    if (!TrayService.instance) TrayService.instance = new TrayService();
    return TrayService.instance;
  }

  init(mainWindow: BrowserWindow): void {
    this.mainWindow = mainWindow;
    // Use a blank/default icon in dev; replace with real icon in production
    const iconPath = path.join(
      app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..', '..', 'resources'),
      'icon.png'
    );
    let icon: Electron.NativeImage;
    try {
      icon = nativeImage.createFromPath(iconPath);
    } catch {
      icon = nativeImage.createEmpty();
    }
    if (icon.isEmpty()) {
      // Fallback: 16x16 transparent PNG
      icon = nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABmJLR0QA/wD/AP+gvaeTAAAADUlEQVQ4jWNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=='
      );
    }

    this.tray = new Tray(icon);
    this.tray.setToolTip('NotebookLM Syncer');
    this.buildMenu();

    this.tray.on('click', () => this.showMainWindow());
    LogService.getInstance().info('Tray initialized', this.CTX);
  }

  buildMenu(): void {
    if (!this.tray) return;
    const watchSvc = WatchService.getInstance();
    const allPaused = this.paused;

    const menu = Menu.buildFromTemplate([
      {
        label: 'NotebookLM Syncer',
        enabled: false,
      },
      { type: 'separator' },
      {
        label: 'Open Dashboard',
        click: () => this.showMainWindow(),
      },
      { type: 'separator' },
      {
        label: allPaused ? 'Resume Sync' : 'Pause Sync',
        click: () => {
          if (allPaused) {
            watchSvc.resumeAll();
            this.paused = false;
          } else {
            watchSvc.pauseAll();
            this.paused = true;
          }
          this.buildMenu();
        },
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          app.quit();
        },
      },
    ]);

    this.tray.setContextMenu(menu);
  }

  setStatus(status: 'idle' | 'syncing' | 'error' | 'paused'): void {
    if (!this.tray) return;
    const labels: Record<string, string> = {
      idle: 'NotebookLM Syncer – Idle',
      syncing: 'NotebookLM Syncer – Syncing…',
      error: 'NotebookLM Syncer – Error',
      paused: 'NotebookLM Syncer – Paused',
    };
    this.tray.setToolTip(labels[status] ?? 'NotebookLM Syncer');
  }

  private showMainWindow(): void {
    if (this.mainWindow) {
      if (this.mainWindow.isMinimized()) this.mainWindow.restore();
      this.mainWindow.show();
      this.mainWindow.focus();
    }
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
