# macOS 版本说明

## 系统要求

- macOS 12 Monterey 或更高版本
- Apple Silicon（arm64）或 Intel（x64）
- 可选：Homebrew FFmpeg，用于 MOV / ProRes 代理预览

## 安装

1. 下载 `media-asset-workbench-v1.0.0-mac-arm64.zip`（Apple Silicon）或 `...-mac-x64.zip`（Intel）。
2. 解压得到 `素材管理工作台.app`。
3. 把 `.app` 拖到「应用程序」文件夹。
4. 当前构建**未签名、未公证**，首次打开会被 Gatekeeper 拦截：
   - 在 Finder 里右键 `.app` →「打开」；
   - 或执行：
     ```bash
     xattr -cr /Applications/素材管理工作台.app
     codesign --force --deep --sign - /Applications/素材管理工作台.app
     open /Applications/素材管理工作台.app
     ```

## FFmpeg（MOV/ProRes 预览）

macOS 构建不内置 FFmpeg。需要 MOV 代理转码时：

```bash
brew install ffmpeg
```

软件会自动查找：

- `/opt/homebrew/bin/ffmpeg`（Apple Silicon）
- `/usr/local/bin/ffmpeg`（Intel）
- 环境变量 `MEDIADESK_FFMPEG`

没有 FFmpeg 时，普通 MP4/WebM 等格式仍可播放；遇到 Chromium 无法解码的 MOV 会提示无法生成预览。

## 数据位置

- 台账与设置：`~/Library/Application Support/素材管理工作台/library.json`
- 缩略图缓存：`~/Library/Application Support/素材管理工作台/thumbs/`
- 视频代理缓存：`~/Library/Application Support/素材管理工作台/proxies/`
- 素材文件夹同步标记：`.mediadesk.json`

## 与 Windows 版的区别

- 文件树显示本机磁盘 `/` 和 `/Volumes` 下的外接磁盘，不再有 C:/D:/E: 盘符。
- 使用 macOS 的「桌面 / 下载 / 文档 / 图片 / 影片」目录。
- 双击重命名、关键词、台账、平台网页、浮动面板、分屏等功能保持一致。
- 不包含 Windows 的 `.exe` / `.lnk` / `.bat`。

## 本地构建

在 macOS 上：

```bash
pnpm install
node _tools/build_mac.js arm64   # Apple Silicon
node _tools/build_mac.js x64     # Intel
```

产物在 `release/mac-<arch>/`，同时生成 `release/media-asset-workbench-v1.0.0-mac-<arch>.zip`。

构建使用 `@electron/packager`，当前不加签名。正式外部分发建议使用 Apple Developer ID 做 codesign 和 notarize。
