# Vendored code

## 品牌图标路径（client bundle 内嵌）

- 来源：`simple-icons`（https://github.com/simple-icons/simple-icons）
- 图标：`wechat`、`tencentqq`
- 许可：CC0 1.0 Universal（public domain dedication）
- 只内嵌了 SVG 的 `path d` 数据，没有引入运行时依赖；微信、QQ 商标归各自权利人所有。

## qrcode.cjs

- Upstream: `qrcode-generator` 1.4.4 — https://github.com/kazuhikoarase/qrcode-generator
- Copyright (c) 2009 Kazuhiko Arase
- License: MIT (http://www.opensource.org/licenses/mit-license.php)
- Vendored because the plugin is installed into a DSH profile and should not require
  network access or a package-manager step to render the WeChat login QR code.
- Unmodified except for the file extension (`.cjs`), which keeps it loadable from ESM
  through `node:module`'s `createRequire`.
