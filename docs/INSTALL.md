# 安装与使用

## 系统要求

- Windows 10 / Windows 11，64 位
- 无需安装，便携版解压即用
- 建议至少 2 GB 可用磁盘空间（含视频代理缓存）

## 下载

从 GitHub Releases 下载最新版：

https://github.com/mingqian001000-hash/media-asset-workbench/releases/latest

下载文件：

- `media-asset-workbench-v1.0.0-win-x64-portable.zip`
- `SHA256SUMS.txt`

核对校验值（PowerShell）：

```powershell
Get-FileHash .\media-asset-workbench-v1.0.0-win-x64-portable.zip -Algorithm SHA256
```

## 首次运行

1. 解压 ZIP 到任意目录，例如 `D:\素材管理工作台`。
2. 双击 `素材管理工作台.exe`。
3. 如果 Windows SmartScreen 提示“未知发布者”，这是因为当前版本未做代码签名：
   - 点“更多信息”；
   - 核对文件来自本仓库 Releases；
   - 点“仍要运行”。

不要把 exe 单独复制出来；必须保留同目录的 `resources`、`locales` 等文件。

## 数据位置

- 本机台账与设置：`%APPDATA%\素材管理工作台\library.json`
- 缩略图缓存：`%APPDATA%\素材管理工作台\thumbs\`
- 视频代理缓存：`%APPDATA%\素材管理工作台\proxies\`
- 素材文件夹里的同步标记：`.mediadesk.json`

从旧版「素材工作台」升级时，首次启动会自动迁移旧数据目录。建议升级前先备份 `%APPDATA%\素材工作台`。

## 卸载

- 直接删除解压出来的程序文件夹即可。
- 如需彻底清除本机数据，再删除 `%APPDATA%\素材管理工作台`。
- 删除软件不会删除你的素材文件夹和 `.mediadesk.json`。

## 常见问题

### 打开 MOV 没有画面

首次打开会自动用 FFmpeg 生成 H.264 代理，进度显示在界面上；等待完成即可。若 `bin\ffmpeg.exe` 缺失，请重新下载完整发布包。

### 平台网页要求重新登录

内嵌网页使用独立的 `persist:platform` 登录状态，和系统浏览器不共享。登录一次后会保留；清理应用数据会退出登录。

### 表格里没有某个素材

表格只显示已经打了关键词的素材。给素材添加关键词后会自动出现。
