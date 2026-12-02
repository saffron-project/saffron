# 复制为富文本 Spec

插件：`plugins/copy-rich-text/`，id `saffron.copy-rich-text`，类型 `publish` · 需求：CP-1、PB-1、PB-3

## 职责

复制方式的参照实现（PB-1）：把文章转换为带内联样式的 HTML 写入剪贴板，供粘贴到没有专门发布插件的平台（如微信公众号）。

## 清单

```json
{ "id": "saffron.copy-rich-text", "name": "复制为富文本", "version": "0.1.0", "apiVersion": 1, "type": "publish",
  "main": "dist/main.js",
  "contributes": { "publishTargets": [{ "id": "copy-rich-text", "name": "复制为富文本", "mode": "copy", "needsAccount": false }] } }
```

## 行为

`publish({ article })`：

1. 先用 `images(parse(article.body))` 收集直接与引用式图片；对每个 `ctx.workspace.resolve(article.path, url)` 能解析为文章库路径的地址，异步 `readFile` 后转为 `data:` URI（MIME 按扩展名推断），建立原 URL → data URI 映射；网络图片保留原地址。不接受内嵌图片数据的平台上，本地图片需用户重新上传（CP-1 验收的已知限制，`docs/prd.md` §功能需求）。
2. 再调用 `toHtml(tree, { inlineStyles, rewriteImage })`，同步查上一步映射替换图片；样式内联到元素上，因为富文本编辑器粘贴时通常丢弃 `<style>` 与 class。内联样式只设置结构性的属性（标题字号与字重、引用左边线、代码等宽字体与底色、表格边框、列表缩进），颜色使用中性色，不依赖当前主题。
3. 不输出文章标题，标题通常由平台单独填写。
4. `ctx.clipboard.write({ html, text: article.body })`。
5. 没有编辑页地址，不打开浏览器（PB-1）。
6. 返回 `{ kind: 'copied' }`；不写发布记录（CP-1）。

## 测试

- ED-1 每种语法的 HTML 快照，粘贴到常见富文本编辑器后样式正确（原生冒烟清单，CP-1）。
- 不调用 `publishHistory.add`。
- 直接与引用式本地图片都以 `data:` URI 嵌入，网络图片保留原地址。
