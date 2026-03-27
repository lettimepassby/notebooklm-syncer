import path from 'path';
import { app } from 'electron';
import { LogService } from '../logging/LogService';

type BrowserContextLike = any;

/**
 * Experimental web automation fallback for NotebookLM source import.
 * This is best-effort and depends on NotebookLM page structure.
 */
export class NotebookLMWebImportService {
  private static instance: NotebookLMWebImportService;
  private readonly CTX = 'NotebookLMWebImportService';
  private context: BrowserContextLike | null = null;

  private constructor() {}

  static getInstance(): NotebookLMWebImportService {
    if (!NotebookLMWebImportService.instance) {
      NotebookLMWebImportService.instance = new NotebookLMWebImportService();
    }
    return NotebookLMWebImportService.instance;
  }

  async importLocalFileToNotebook(notebookId: string, filePath: string): Promise<void> {
    await this.uploadWithOptionalReplace(notebookId, filePath, undefined);
  }

  async replaceLocalFileInNotebook(
    notebookId: string,
    filePath: string,
    sourceTitle: string
  ): Promise<void> {
    await this.uploadWithOptionalReplace(notebookId, filePath, sourceTitle);
  }

  private async uploadWithOptionalReplace(
    notebookId: string,
    filePath: string,
    sourceTitle?: string
  ): Promise<void> {
    const ctx = await this.ensureContext();
    const page = await ctx.newPage();

    try {
      await this.openNotebookPage(page, notebookId);

      if (sourceTitle) {
        const deletion = await this.tryDeleteSourceByTitle(page, sourceTitle);
        LogService.getInstance().info(
          `NotebookLM source delete status before re-import: ${sourceTitle} (found=${deletion.found}, deleted=${deletion.deleted})`,
          this.CTX
        );
        if (deletion.found && !deletion.deleted) {
          throw new Error(`已找到旧来源但删除失败：${sourceTitle}`);
        }
      }

      await this.uploadFileViaUi(page, filePath);

      // Give UI backend enough time to enqueue import.
      await page.waitForTimeout(3000);
      LogService.getInstance().info(
        `NotebookLM web import queued: ${path.basename(filePath)} -> notebook ${notebookId}`,
        this.CTX
      );
    } finally {
      await page.close();
    }
  }

  private async openNotebookPage(page: any, notebookId: string): Promise<void> {
    const candidateUrls = [
      `https://notebooklm.google.com/notebook/${notebookId}`,
      `https://notebooklm.google.com/notebook/${notebookId}/sources`,
    ];

    for (const url of candidateUrls) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        return;
      } catch {
        // try next
      }
    }
    throw new Error('无法打开 NotebookLM 笔记本页面。');
  }

  private async uploadFileViaUi(page: any, filePath: string): Promise<void> {
    await this.tryClickByRole(
      page,
      /Add source|添加来源|Add sources|添加来源项|add\s*添加来源/i,
      6000
    );

    const uploadButton = page
      .getByRole('button', { name: /upload\s*上传文件|上传文件|Upload file|upload/i })
      .first();

    const chooserPromise = page.waitForEvent('filechooser', { timeout: 10000 }).catch(() => null);
    await uploadButton.click({ timeout: 15000 });
    const chooser = await chooserPromise;

    if (chooser) {
      await chooser.setFiles(filePath);
      return;
    }

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.waitFor({ state: 'attached', timeout: 10000 });
    await fileInput.setInputFiles(filePath);
  }

  private async tryDeleteSourceByTitle(page: any, sourceTitle: string): Promise<{ found: boolean; deleted: boolean }> {
    const candidates = [sourceTitle, path.basename(sourceTitle)].filter(Boolean);

    for (const name of candidates) {
      const sourceNode = page.getByText(name, { exact: false }).first();
      const visible = await sourceNode.isVisible({ timeout: 3000 }).catch(() => false);
      if (!visible) continue;

      await sourceNode.click({ timeout: 5000 }).catch(() => undefined);

      // Try to scope delete actions near current source item first.
      const rowScopedDelete = await this.tryDeleteFromSourceRow(sourceNode);
      if (rowScopedDelete) {
        await page.waitForTimeout(1000);
        return { found: true, deleted: true };
      }

      // Fallback: page-level action menu.
      await this.tryClickByRole(page, /More|更多|操作|选项|more_vert/i, 2000);
      const deleted = await this.tryClickByRole(page, /Delete source|删除来源|删除|移除来源|Remove source/i, 4000);
      if (deleted) {
        await this.tryClickByRole(page, /Delete|删除|确认|继续|Confirm/i, 2000);
        await page.waitForTimeout(1000);
        return { found: true, deleted: true };
      }

      return { found: true, deleted: false };
    }

    return { found: false, deleted: false };
  }

  private async tryDeleteFromSourceRow(sourceNode: any): Promise<boolean> {
    try {
      const row = sourceNode.locator(
        'xpath=ancestor::*[@role="listitem" or self::li or contains(@class,"source")][1]'
      );

      const rowVisible = await row.first().isVisible({ timeout: 1500 }).catch(() => false);
      if (!rowVisible) return false;

      const inlineDelete = row
        .first()
        .getByRole('button', { name: /Delete source|删除来源|删除|移除来源|Remove source/i })
        .first();
      const canInlineDelete = await inlineDelete.isVisible({ timeout: 1000 }).catch(() => false);
      if (canInlineDelete) {
        await inlineDelete.click({ timeout: 2000 });
        await this.tryClickByRole(row.first(), /Delete|删除|确认|继续|Confirm/i, 1500);
        return true;
      }

      const rowMore = row
        .first()
        .getByRole('button', { name: /More|更多|操作|选项|more_vert/i })
        .first();
      const canRowMore = await rowMore.isVisible({ timeout: 1000 }).catch(() => false);
      if (!canRowMore) return false;

      await rowMore.click({ timeout: 2000 });
      const parentPage = row.first().page();
      const deleted = await this.tryClickByRole(
        parentPage,
        /Delete source|删除来源|删除|移除来源|Remove source/i,
        2500
      );
      if (!deleted) return false;
      await this.tryClickByRole(parentPage, /Delete|删除|确认|继续|Confirm/i, 1500);
      return true;
    } catch {
      return false;
    }
  }

  private async tryClickByRole(page: any, name: RegExp, timeoutMs: number): Promise<boolean> {
    try {
      await page.getByRole('button', { name }).first().click({ timeout: timeoutMs });
      return true;
    } catch {
      return false;
    }
  }

  private async ensureContext(): Promise<BrowserContextLike> {
    if (this.context) return this.context;

    let playwrightModule: unknown;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      playwrightModule = require('playwright');
    } catch {
      throw new Error('缺少 playwright 依赖，请执行 npm install playwright');
    }

    const playwright = playwrightModule as {
      chromium: {
        launchPersistentContext: (
          userDataDir: string,
          options: {
            headless: boolean;
            channel?: string;
            args?: string[];
            viewport?: null;
          }
        ) => Promise<BrowserContextLike>;
      };
    };

    const userDataDir = path.join(app.getPath('userData'), 'notebooklm-web-profile');
    this.context = await playwright.chromium.launchPersistentContext(userDataDir, {
      headless: false,
      channel: 'chrome',
      args: ['--disable-blink-features=AutomationControlled'],
      viewport: null,
    });
    return this.context;
  }
}
