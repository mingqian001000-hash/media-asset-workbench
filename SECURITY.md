# 安全说明

## 报告问题

如果你发现安全问题，请不要在公开 Issue 中贴出账号、Cookie、令牌或完整个人路径。请通过 GitHub 仓库的 **Security → Report a vulnerability** 私下报告，或直接联系仓库维护者。

## 数据与隐私

- 素材库、台账、缩略图缓存、代理视频都保存在本机。
- 平台网页登录状态保存在 Electron 的 `persist:platform` 分区中，不会写入项目仓库。
- 软件不上传素材文件，也不包含遥测。
- `.mediadesk.json` 只保存台账字段，不保存账号密码。

## 发布包

- 便携版未做代码签名，Windows SmartScreen 可能提示未知发布者；请从本仓库 Releases 下载并核对 `SHA256SUMS.txt`。
- 第三方组件及许可证见 `THIRD_PARTY_NOTICES.md`。
