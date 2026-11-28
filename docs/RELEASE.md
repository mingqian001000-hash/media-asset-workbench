# 发布流程

## 1. 准备版本

1. 修改 `package.json` 的 `version`。
2. 在 `CHANGELOG.md` 顶部增加对应版本条目。
3. 更新 README 中显示的版本和下载文件名（如版本号出现在文档中）。

版本号遵循语义化版本：`MAJOR.MINOR.PATCH`。

## 2. 本地验证

```powershell
pnpm install
pnpm run dev
pnpm run build
pnpm run package
```

手动验收清单见 `CONTRIBUTING.md`。

## 3. 生成发布物

`pnpm run package` 会生成：

```text
release/media-asset-workbench-v<版本>-win-x64-portable.zip
release/SHA256SUMS.txt
```

校验：

```powershell
Get-FileHash .\release\media-asset-workbench-v1.0.0-win-x64-portable.zip -Algorithm SHA256
```

## 4. 创建 Git 标签并发布

```powershell
git tag v1.0.0
git push origin main
git push origin v1.0.0

gh release create v1.0.0 `
  "release/media-asset-workbench-v1.0.0-win-x64-portable.zip" `
  "release/SHA256SUMS.txt" `
  --title "素材管理工作台 v1.0.0" `
  --notes-file CHANGELOG.md
```

也可以在 GitHub 网页手动创建 Release 并上传 ZIP 与校验文件。

## 5. GitHub Actions

`.github/workflows/release.yml` 支持手动触发和标签触发：

- 构建 Windows 便携版；
- 上传 ZIP 与校验文件；
- 标签触发时自动创建 GitHub Release。

需要在仓库 Settings → Actions 中允许工作流写入 Release。

## 6. 发布后检查

- Release 页面能下载 ZIP；
- SHA256 与本地一致；
- 解压后 `素材管理工作台.exe` 可启动；
- README 的 Releases 链接可访问；
- 变更日志与实际版本一致。
