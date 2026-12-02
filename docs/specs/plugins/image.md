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

- 激活时 `ctx.editor.registerDropHandler({ mimeTypes: ['image/*'] }, handler)`，并注册 `saffron.image.insert`。
- `saffron.image.insert`：`ctx.workspace.pickFiles({ title: '插入图片', exts: ['png','jpg','jpeg','gif','webp','svg','avif'], multiple: true })`，对每个文件执行保存与插入。
- 保存：`ctx.workspace.writeAsset(当前文章, 文件名, 数据)`，得到引用路径；文件名：
  - 有原文件名（拖入、选择文件）时使用原文件名；先按 `ValidName` 清洗：`/ \ : * ? " < > |` 与控制字符替换为 `-`，空格替换为 `-`，去掉首尾空白与结尾 `.`，结果为空则用 `image`；
  - 没有文件名（截图粘贴）时为 `image-YYYYMMDD-HHmmss.<扩展名>`，扩展名按 MIME 类型；
  - 重名由 `workspace` 加序号（`docs/specs/core/workspace.md` §读取与资源写入）。
- 插入：每张图片一行 `![](assets/文件名)`，多张图片之间换行；`ctx.editor.insertMarkdown` 插入在光标处。文件名中的 `(`, `)`, `#`, `%`, `?` 在写入前百分号编码，保证任何合法文件名都解析为正确的目标地址。
- 单个文件超过 20 MB 或不是图片：跳过该文件并通知「图片过大」或「不是图片」。
- 没有打开文章时命令不可用。

## 测试

- 粘贴、拖入、命令三种方式都在 `assets/` 中生成文件并插入引用，引用的图片立即显示（IMG-1、ED-6）。
- 文件名含括号、`#`、空格的图片插入后仍正确显示。
- 同名图片生成不同文件名（IMG-1）。
- 截图粘贴的命名规则。
