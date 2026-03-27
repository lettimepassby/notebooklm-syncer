# NotebookLM Syncer

一个基于 Electron + React + TypeScript 的桌面工具，用于监听本地文件夹并自动同步到 Google Drive，然后通过 NotebookLM 网页自动化流程导入来源。

## 当前方案（2026-03）

- 已移除 `NotebookLMDirect` 私有 API 方案。
- 主链路为：本地文件监听 -> 同步队列 -> Google Drive API 上传 -> NotebookLM 网页自动化导入。
- 更新文件时采用严格替换策略：先删除旧来源，再添加新来源（删除失败则中止导入，避免重复来源）。

## 核心功能

- 文件夹递归监听（支持 debounce）。
- 同步队列与重试（可区分可重试/不可重试错误）。
- Google OAuth 授权、token 保存与自动刷新。
- Google Drive API 上传/更新/删除。
- NotebookLM 网页自动化导入（基于 Playwright）。
- 本地 SQLite 持久化（设置、快照、历史、日志）。

## 快速开始

```bash
npm install
npm run dev
```

## 构建

```bash
npm run build
npm run build:main
npm run dist
```

## 测试

```bash
npm test
```

## 目录概览

```text
src/
  main/            Electron 主进程
  preload/         IPC 桥接
  renderer/        React 前端
  shared/types/    共享类型与 IPC 常量
  modules/
    google/        Google Drive 同步与桥接适配
    notebooklm/    NotebookLM 网页自动化导入
    watcher/       文件监听与快照
    sync/          同步队列
    storage/       SQLite
    security/      凭据存储
    logging/       日志服务
    settings/      设置服务
    tray/          托盘服务
tests/unit/        单元测试
```

## TODO

- [ ] 优化 NotebookLM 自动化逻辑（选择器稳定性、删除命中率、多语言页面兼容、失败诊断截图）。

## AI 说明

本程序包含由 AI 辅助编写与迭代的代码。

## 发布到 GitHub

当前工作目录若尚未初始化 Git，可执行：

```bash
git init
git add .
git commit -m "chore: initialize notebooklm-syncer"
git branch -M main
git remote add origin <你的仓库地址>
git push -u origin main
```

如果仓库已存在，只需：

```bash
git add README.md
git commit -m "docs: update README summary and todo"
git push
```
