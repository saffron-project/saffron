# url 发布 Spec

插件：`plugins/copy-rich-text/`，id `saffron.copy-rich-text`，类型 `publish` · 需求：CP-1、CP-2、PB-1、PB-3

## 职责

复制方式的参照实现（PB-1）：把文章转换为带内联样式的 HTML 写入剪贴板，并在系统浏览器中打开当前便捷发布卡片保存的网页，供粘贴到没有专门发布插件的平台（如微信公众号）。插件与发布目标的 id 保持 `copy-rich-text`，避免已有启用状态与便捷发布卡片失效；用户可见名称为「url 发布」。

## 清单

```json
{ "id": "saffron.copy-rich-text", "name": "url 发布", "version": "0.1.0", "apiVersion": 1, "type": "publish",
  "main": "dist/main.js",
  "contributes": {
    "publishTargets": [{ "id": "copy-rich-text", "name": "url 发布", "mode": "copy", "needsAccount": false,
      "setup": [{ "key": "url", "title": "网页 URL", "type": "string", "default": "", "placeholder": "https://example.com/editor" }] }] } }
```

## 行为

`publish({ article, options })`：

1. 读取 `options.url` 并去除首尾空白。`options` 中没有 `url` 键时，把它视为按卡片配置前创建的旧卡片，改用 `ctx.settings.get<string>('url')` 读取兼容值；`options.url` 存在但为空时不回退。最终值为空时先通知「添加 url 发布卡片时请填写网页 URL」，再以 `invalid` 失败，不写剪贴板、不打开浏览器；非空时按 `URL` 解析并取其规范化 `href`，只允许完整的 `http:` 与 `https:` 地址；无法解析、缺少 `//`、使用其他 scheme，或规范化结果含有非法百分号转义时，先通知「网页 URL 必须是完整的 http 或 https 地址」，再以 `invalid` 失败，且不产生任何剪贴板或浏览器副作用（CP-2）。
2. 用 `images(parse(article.body))` 收集直接与引用式图片；对每个 `ctx.workspace.resolve(article.path, url)` 能解析为文章库路径的地址，异步 `readFile` 后转为 `data:` URI（MIME 按扩展名推断），建立原 URL → data URI 映射；网络图片保留原地址。不接受内嵌图片数据的平台上，本地图片需用户重新上传（CP-1 验收的已知限制，`docs/prd.md` §功能需求）。
3. 再调用 `toHtml(tree, { inlineStyles, rewriteImage })`，同步查上一步映射替换图片；样式内联到元素上，因为富文本编辑器粘贴时通常丢弃 `<style>` 与 class。内联样式只设置结构性的属性（标题字号与字重、引用左边线、代码等宽字体与底色、表格边框、列表缩进），颜色使用中性色，不依赖当前主题。
4. 不输出文章标题，标题通常由平台单独填写。
5. `ctx.clipboard.write({ html, text: article.body })`。
6. 剪贴板写入成功后，用第 1 步的地址调用 `ctx.shell.openExternal`（CP-2、PB-1）。
7. 返回 `{ kind: 'copied' }`；不写发布记录（CP-1）。

## 测试

- ED-1 每种语法的 HTML 快照，粘贴到常见富文本编辑器后样式正确（原生冒烟清单，CP-1）。
- 不调用 `publishHistory.add`。
- 直接与引用式本地图片都以 `data:` URI 嵌入，网络图片保留原地址。
- 卡片配置合法的 `http` / `https` 地址时，剪贴板写入后调用 `shell.openExternal` 打开规范化后的同一地址；非法百分号转义也在产生副作用前拒绝（CP-2）。
- 未配置、空白、无法解析或非 `http` / `https` 的地址：发布失败，且不写剪贴板、不打开浏览器（CP-2）。
- 没有 `url` 键的旧卡片能使用兼容设置值；卡片自己的 `url` 优先于兼容设置值。
- 端到端链路：添加 url 发布卡片时输入合法地址并提交后，无需重启即可执行复制发布，且 `openExternal` 收到该卡片保存的地址。
