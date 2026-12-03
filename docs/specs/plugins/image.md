# 图片 Spec

插件：`plugins/image/`，id `saffron.image`，类型 `feature` · 需求：IMG-1、ED-6、CMD-3

## 职责

把粘贴、拖入或从文件选择的图片保存到文章同级的 `assets/` 文件夹，并在光标处插入相对路径引用。上传到平台不在本插件，由各发布插件负责。

## 清单

```json
{ "id": "saffron.image", "name": "图片", "version": "0.1.0", "apiVersion": 1, "type": "feature",
  "main": "dist/main.js",
  "contributes": { "commands": [{ "id": "saffron.image.insert", "title": "插入图片" }] } }
```

## 行为

- 激活时 `ctx.editor.registerDropHandler({ mimeTypes: ['image/png','image/jpeg','image/gif','image/webp','image/svg+xml','image/avif'] }, handler)`，并注册 `saffron.image.insert`（注册时 `enabled:false`）。激活时先读取一次当前文章并同步 enabled，之后插件订阅 `onDidChangeCurrent`，用缓存的当前文章调用命令句柄 `setEnabled`：没有打开文章时命令不可用。
- `saffron.image.insert`：`ctx.workspace.pickFiles({ title: '插入图片', exts: ['png','jpg','jpeg','gif','webp','svg','avif'], multiple: true })`。对 `result.files` 中每个文件执行保存，并把全部 Markdown 一次性交给 `ctx.editor.insertMarkdown`；`result.skipped` 中 `too_large` 的文件逐个通知「图片过大（上限 20 MB）」，`unreadable` 的文件通知「无法读取图片」。
- 保存：`ctx.workspace.writeAsset(当前文章, 文件名, 数据)`，得到引用路径；文件名：
  - 有原文件名（拖入、选择文件）时使用原文件名；先按 `ValidName` 清洗：`/ \ : * ? " < > |` 与控制字符替换为 `-`，空格替换为 `-`，去掉首尾空白与结尾 `.`，结果为空则用 `image`；
  - 没有文件名（截图粘贴）时为 `image-YYYYMMDD-HHmmss.<扩展名>`，扩展名按 MIME 类型；
  - 重名由 `workspace` 加序号（`docs/specs/core/workspace.md` §读取与资源写入）。
- 插入引用必须使用 `writeAsset` 返回的最终未编码引用路径，不得用原文件名重拼；只有在生成 Markdown 字符串时才对引用路径逐段百分号编码。每张图片一行 `![](<编码后的引用路径>)`，多张图片之间换行。
- 粘贴 / 拖入路径遵守 `DropHandler` 契约：handler 保存文件后拼接并**返回** Markdown，由编辑器插件插入，不得再调用 `ctx.editor.insertMarkdown`；保存时使用宿主传入的 `article.path`。只有「插入图片」命令才直接调用 `ctx.editor.insertMarkdown`。
- 粘贴 / 拖入时超过 20 MB 或 MIME 不匹配的文件由宿主预检并通知，图片插件不重复通知；`pickFiles` 的 `skipped` 由图片插件按上一条通知。文件选择完成后重新读取当前文章；若已没有文章则中止。

## 测试

- 粘贴、拖入、命令三种方式都在 `assets/` 中生成文件并插入引用，引用的图片立即显示（IMG-1、ED-6）。
- 文件名含括号、`#`、空格的图片插入后仍正确显示。
- 同名图片生成不同文件名，且插入的引用指向 `writeAsset` 返回的新文件（IMG-1）。
- 截图粘贴的命名规则。
