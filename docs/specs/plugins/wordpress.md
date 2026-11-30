# WordPress Spec

插件：`plugins/wordpress/`，id `saffron.wordpress`，类型 `publish` · 需求：WP-1 ~ WP-5、PB-1、PH-1 · 界面：`docs/design.md` §D5、§E3

## 职责

通过 WordPress REST API 发布文章到自托管 WordPress 5.6 及以上版本：账号管理、Markdown 转 HTML、上传本地图片、分类与标签、再次发布时更新原文章、写入发布记录。所有网络请求经 `ctx.net.fetch`。

## 清单

```json
{ "id": "saffron.wordpress", "name": "WordPress", "version": "0.1.0", "apiVersion": 1, "type": "publish",
  "main": "dist/main.js",
  "contributes": {
    "publishTargets": [{ "id": "wordpress", "name": "WordPress", "mode": "api", "needsAccount": true,
      "options": [{ "key": "status", "default": "publish",
                    "choices": [{ "value": "draft", "label": "草稿" }, { "value": "publish", "label": "公开" }] }] }],
    "settingsPage": { "view": "settings", "keywords": ["账号", "应用密码", "站点"] },
    "commands": [{ "id": "wordpress.addAccount", "title": "添加 WordPress 账号" }]
  } }
```

## 账号（WP-1）

- `ctx.storage` 的 `accounts`：`{ id: string; site: string; username: string }[]`。
  - `site` 规范化为 `https://host[/路径]`（用户输入不带协议时补 `https://`，去掉末尾的 `/`）；
  - `id` 为 `<username>@<site 去掉协议>`，写入发布记录的 `account` 字段（满足 WP-1「站点地址 + 用户名」）；
  - `label` 为 `<username> · <site 去掉协议>`（E3）。
- 应用密码存入 `ctx.secrets` 的 `password:<id>`，不写入 `storage`。
- 添加账号（D5）：表单为站点地址、用户名、应用密码，按钮「校验并保存」为 `busyButton`。校验步骤：
  1. `GET <site>/wp-json/`；404 或不是 JSON 时改用 `<site>/?rest_route=/`（站点未开启固定链接）；仍失败 →「未找到 WordPress REST API」。
  2. 响应的 `authentication` 中没有 `application-passwords` →「需要 WordPress 5.6 及以上版本并启用应用密码」。
  3. `GET <api>/wp/v2/users/me?context=edit`，Basic 认证（用户名 + 应用密码）；401 →「用户名或应用密码错误」；用户没有 `publish_posts` 能力 →「该账号没有发布文章的权限」。
  4. 通过后保存，关闭对话框并返回新账号。失败时在按钮上方显示原因，对话框不关闭（D5）。
- 删除账号（E3 `[删除]`）：从 `accounts` 删除并删除钥匙串条目；引用它的卡片变为「需要配置账号」。
- 钥匙串不可用（`unsupported`）：校验通过后提示「系统钥匙串不可用，无法保存应用密码」，不保存账号。

## 发布

`publish({ article, account, options }, progress)`：

1. **图片（WP-3）**：`markdown.images(parse(article.body))` 中 `ctx.workspace.resolve` 能解析为文章库路径的图片，逐个 `readFile` 后 `POST <api>/wp/v2/media`（multipart，字段 `file`），进度「图片 i/n」。上传结果按 `<账号 id>:<文件内容 SHA-256>` 缓存在 `storage` 的 `media` 中，再次发布时不重复上传；缓存的媒体在 WordPress 上已被删除（发布时引用返回 404）不做检测，由用户删除缓存——见 §待定。
2. **HTML（WP-2）**：`toHtml(tree, { rewriteImage })`，本地图片换成媒体库地址；本地文章正文与图片文件不变。
3. **分类与标签（WP-5）**：`article.meta.categories`、`article.meta.tags`（字符串或字符串数组）。每个名称 `GET <api>/wp/v2/categories?search=<名称>` 找名称完全相同（不区分大小写）的项，没有则 `POST` 创建；标签同理用 `tags`。
4. **新建或更新（WP-4）**：从 `ctx.publishHistory.list(article.path)` 取 `platform === 'wordpress' && account === account.id` 的第一条记录：
   - 有且带 `id`：`POST <api>/wp/v2/posts/<id>` 更新；返回 404（文章已在 WordPress 上删除）时改为新建。
   - 否则 `POST <api>/wp/v2/posts` 新建。
   - 请求体：`title`（`article.title`）、`content`、`status`（`options.status`）、`categories`、`tags`。
5. **发布记录（PH-1）**：`ctx.publishHistory.add(article.path, { platform: 'wordpress', account: account.id, url, id: String(post.id), status: 公开 | 草稿 })`；`url` 公开时为 `post.link`，草稿时为 `<site>/wp-admin/post.php?post=<id>&action=edit`。
6. 返回 `{ kind: 'published', url }`。

错误：HTTP 401 →「应用密码无效」；403 →「没有权限」；其他非 2xx → `WordPress 返回 <状态码>：<响应中的 message>`；网络错误按 `ctx.net.fetch` 的错误原文。错误作为异常抛出，由便捷发布显示（PB-3）。

## 设置页（E3）

`settings` 视图：账号列表（每行 `label` 与 `[删除]`）与「添加账号」（打开 D5）；不显示应用密码的存储方式。

## 测试

- 契约测试：Docker 中的 WordPress 5.6 与最新版，覆盖 WP-1 ~ WP-5 的验收标准（`docs/develop.md` §测试）。
- 单元测试（`ctx` 使用假实现）：站点地址规范化；`rest_route` 回退；分类按名称匹配与创建；有记录时更新、404 时新建；图片缓存命中时不重复上传。
- 同一篇文章发布到两个站点，两条记录互不串用（WP-4）。
- 复制出的文章带着原记录，再次发布更新同一篇 WordPress 文章；删去副本的记录后作为新文章发布（WP-4）。

## 待定

- 媒体缓存失效：MVP 不检测媒体是否在 WordPress 上被删除；如实际使用中出现问题，再加上「发布前 `HEAD` 媒体地址」的检测。
