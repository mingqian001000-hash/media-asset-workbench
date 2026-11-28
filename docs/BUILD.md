# 构建说明

## 环境

- Windows 10/11 x64
- Node.js >= 20
- pnpm
- 网络可访问 Electron 下载源

## 安装依赖

```powershell
pnpm install
```

Electron 会被下载到 pnpm 存储目录，`xlsx` 用于台账导入导出。

## 开发运行

```powershell
pnpm run dev
```

## 构建便携版

```powershell
pnpm run build
```

脚本会把 Electron 运行时、应用代码、`xlsx` 依赖、`assets`、`docs`、`bin` 组装到：

```text
release\素材管理工作台\
```

入口：

```text
release\素材管理工作台\素材管理工作台.exe
```

## 打包 ZIP

```powershell
pnpm run package
```

会先执行构建，然后生成：

- `release\media-asset-workbench-v1.0.0-win-x64-portable.zip`
- `release\SHA256SUMS.txt`

ZIP 内顶层目录为 `素材管理工作台/`，解压后直接运行 exe。

## 目录结构

```text
src/main/        Electron 主进程、扫描、转码、台账存储
src/renderer/    界面、播放器、表格、网页面板
assets/          图标等静态资源
bin/             FFmpeg 与许可证
docs/            安装、构建、发布、隐私文档和截图
_tools/          构建与打包脚本
release/         构建产物（不提交到 Git）
```

## 注意事项

- `release/`、`node_modules/`、临时测试目录不要提交。
- 修改 `package.json` 版本后，同步更新 `CHANGELOG.md`。
- 发布前运行 `CONTRIBUTING.md` 中的手动验收清单。
