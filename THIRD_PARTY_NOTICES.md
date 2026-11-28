# 第三方组件与许可证说明

素材管理工作台本身以 MIT License 发布。发布包中包含以下第三方组件，它们各自保留原有许可证。

## Electron

- 版本：45.5.0
- 许可证：MIT
- 项目主页：https://www.electronjs.org/
- 说明：Electron 内含 Chromium、Node.js 及其他开源组件，完整许可证见发布包 `resources` 中的 Electron 许可证文件及 https://github.com/electron/electron/tree/main/LICENSE 。

## SheetJS Community Edition (xlsx)

- 版本：0.18.5
- 许可证：Apache License 2.0
- 项目主页：https://sheetjs.com/
- 用途：导入/导出 Excel 台账。

## FFmpeg

- 版本：4.1（随包提供 Windows 静态构建）
- 许可证：GNU General Public License v3.0（GPLv3）
- 项目主页：https://ffmpeg.org/
- 源码获取：https://ffmpeg.org/download.html
- 发布包内许可证全文：`bin/COPYING.GPLv3.txt`
- 用途：为 Chromium 无法直接解码的 MOV / ProRes 等视频生成 H.264 预览代理。

FFmpeg 是独立可执行程序，按 GPLv3 分发；本项目的 MIT 许可证不改变 FFmpeg 的许可证。若重新分发本软件，请保留 `bin/ffmpeg.exe`、`bin/COPYING.GPLv3.txt` 及本说明。

## 字体与图标

- 界面使用系统字体（Microsoft YaHei UI / Segoe UI）。
- 应用图标为项目自带资源。

## 无担保声明

本软件按“现状”提供，不附带任何明示或暗示的担保。使用平台网页、账号登录和上传功能时，请遵守对应平台的服务条款。
