# 参与开发

感谢参与素材管理工作台。提交改动前请先阅读本说明。

## 环境

- Windows 10/11 x64
- Node.js >= 20
- pnpm（推荐 9 或 10）
- 可选：FFmpeg 4.1 静态构建放在 `bin/ffmpeg.exe`，用于 MOV 代理预览

## 本地运行

```powershell
pnpm install
pnpm run dev
```

## 构建便携版

```powershell
pnpm run build
```

产物在 `release/素材管理工作台/`。

## 打包发布 ZIP

```powershell
pnpm run build
pnpm run package
```

产物在 `release/`，包含 `素材管理工作台-v<版本>-win-x64-portable.zip` 和 `SHA256SUMS.txt`。

## 提交规范

- 一个提交只做一件事，提交信息用中文或英文均可，建议采用 `feat:`、`fix:`、`docs:`、`chore:` 前缀。
- 修改用户可见功能时，同步更新 `README.md` 和 `CHANGELOG.md`。
- 不提交 `node_modules/`、`release/`、本机数据、临时测试文件夹或任何账号令牌。
- 改动素材/记录字段时，同时检查：台账导入导出、`.mediadesk.json`、全库搜索、记录迁移。
- 改动主进程 IPC 时，同步检查 `src/main/preload.js` 的暴露范围和 `contextIsolation` 安全边界。

## 手动验收清单

- [ ] 启动后能打开文件夹、切换素材
- [ ] 图片/视频预览正常，MOV 代理能生成
- [ ] 关键词编辑、表格同步、30 组/120 字限制正常
- [ ] 表格只显示已打关键词的素材
- [ ] 平台网页能打开、登录状态保留、填入链接与关键词正常
- [ ] 浮动面板、分屏、后退正常
- [ ] 双击重命名文件夹/素材后，路径和记录同步
- [ ] 关闭再打开，数据仍在
