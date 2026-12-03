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
    "commands": [{ "id": "saffron.wordpress.addAccount", "title": "添加 WordPress 账号" }]
  } }
```

## 账号（WP-1）

- `ctx.storage` 的 `accounts`：`{ id: string; site: string; username: string; prettyLinks: boolean }[]`。
  - `site` 规范化为 `https://host[/路径]`（用户输入不带协议时补 `https://`，去掉末尾的 `/`）；
  - `id` 为 `<username>@<site 去掉协议>`，写入发布记录的 `account` 字段（满足 WP-1「站点地址 + 用户名」）；
  - `label` 为 `<username> · <site 去掉协议>`（E3）；
  - `prettyLinks` 记录探测结果，决定 API 地址的构造（§API 地址）。
- 应用密码存入 `ctx.secrets` 的 `password:<id>`，不写入 `storage`。
- 添加账号（D5）：表单为站点地址、用户名、应用密码，按钮「校验并保存」为 `busyButton`，点击后由 `onBusyClick` 校验。校验步骤：
  1. `GET <site>/wp-json/`；404 或不是 JSON 时改用 `<site>/?rest_route=/`（站点未开启固定链接，`prettyLinks` 记为 `false`）；仍失败 →「未找到 WordPress REST API」。
  2. 响应的 `authentication` 中没有 `application-passwords` →「需要 WordPress 5.6 及以上版本并启用应用密码」。
  3. `GET users/me?context=edit`（§API 地址）；401 →「用户名或应用密码错误」；用户没有 `publish_posts` 能力 →「该账号没有发布文章的权限」；没有 `upload_files` 能力 →「该账号不能上传图片（需要作者及以上角色）」；没有 `manage_categories` 能力时仍然接受账号，但发布时按 §分类与标签 处理。
  4. 通过后保存，关闭对话框并返回新账号。失败时用 `updateDialog` 在按钮上方显示原因，对话框不关闭（D5）。
- 删除账号（E3 `[删除]`）：从 `accounts` 删除并删除钥匙串条目，然后调用 `ctx.publish.notifyAccountsChanged('wordpress')`；引用它的卡片变为「需要配置账号」。添加账号成功后同样通知。
- 钥匙串不可用（`unsupported`）：校验通过后提示「系统钥匙串不可用，无法保存应用密码」，不保存账号。

## API 地址

`apiUrl(account, route, query?)` 按 `prettyLinks` 构造：

- `true`：`<site>/wp-json/wp/v2/<route>?<query>`；
- `false`：`route` 编码进参数：`<site>/?rest_route=/wp/v2/<route>&<query>`（`route` 中的 `/` 不编码，`query` 按键值编码拼接）。

每个请求都带 `Authorization: Basic <base64(username:password)>`；密码在发布开始时 `ctx.secrets.get('password:' + account.id)` 读取，缺失视为账号失效：发布失败，原因「找不到该账号的应用密码，请在设置中重新添加账号」。

## 发布

`publish({ article, account, options }, progress)` 开始时先用 `account.id` 重新读取 `ctx.storage.accounts` 中的完整账号记录（`site`、`username`、`prettyLinks`）；找不到或 `account` 为 `null` 时按账号失效处理。`listAccounts` 返回的 `Account` 只承担 `{ id, label }` 契约，不把扩展字段作为 API 依赖。

0. **补偿**：检查 `storage` 中 `pending:<article.path>:<account.id>`；存在（上次发布成功但写记录失败）时先按其中的内容重试写发布记录，成功后删除该键，再继续本次发布；补偿重试失败时立即中止本次发布，不创建或更新任何远端对象，避免把同一文章重复发布。
1. **图片（WP-3）**：`const tree = parse(article.body)`，对 `markdown.images(tree)` 中 `ctx.workspace.resolve` 能解析为文章库路径的图片，逐个 `readFile` 后 `POST apiUrl('media')`（multipart，字段 `file`），进度「图片 i/n」。上传结果按每项一个键缓存：`media:<account.id>:<文件内容 SHA-256>` → `{ url, mediaId, uploadedAt }`，避免单个存储值超过 1 MB；再次发布时不重复上传。缓存写入失败只放弃缓存，不使发布失败。已上传的媒体在 WordPress 上被删除后再次发布不会重新上传（WP-3 验收的已知限制，`docs/prd.md` §功能需求）。
2. **HTML（WP-2）**：复用上一步的 `tree` 调用 `toHtml(tree, { rewriteImage })`，本地图片换成媒体库地址；本地文章正文与图片文件不变。
3. **分类与标签（WP-5）**：`article.meta.categories`、`article.meta.tags`（字符串或字符串数组）。每个名称 `GET apiUrl('categories', 'context=view&per_page=100&search=<名称>')`，在结果（含分页，最多 5 页）中找名称完全相同（不区分大小写）的项，没有则 `POST` 创建；标签同理用 `tags`。创建返回 403 时发布失败，原因「该账号没有创建分类的权限，请先在 WordPress 中创建「<名称>」」；标签创建 403 同理。
4. **新建或更新（WP-4）**：从 `ctx.publishHistory.list(article.path)` 取 `platform === 'wordpress' && account === account.id` 的第一条记录：
   - 有且带 `id`：`POST apiUrl('posts/<id>')` 更新；返回 404（文章已在 WordPress 上删除）时改为新建。
   - 否则 `POST apiUrl('posts')` 新建。
   - 请求体：`title`（`article.title`）、`content`、`status`（`options.status`）、`categories`、`tags`。
5. **发布记录（PH-1）**：远端文章创建 / 更新成功后立即生成一次 RFC 3339 `at`，先把包含该 `at` 的 `{ platform: 'wordpress', account: account.id, url, id: String(post.id), status: 公开 | 草稿, at }` 写入 `storage` 的 `pending:<article.path>:<account.id>`，再 `ctx.publishHistory.add`；成功后删除 `pending`。补偿重试必须复用 pending 中的原始 `at`，并先读取现有记录：若相同 `platform + account + id` 已存在，则跳过 `add` 只删除 `pending`，避免删除失败后的重复记录。`add` 失败时发布以错误结束，原因「已发布成功，但写入发布记录失败，下次发布时会自动补写」——补偿见第 0 步，不会因此重复创建文章。`url` 公开时为 `post.link`，草稿时为 `<site>/wp-admin/post.php?post=<id>&action=edit`。
6. 返回 `{ kind: 'published', url }`。

错误：HTTP 401 →「应用密码无效」；403 按接口区分——`media` 为「该账号没有上传文件的权限」，分类 / 标签创建按第 3 步，其余为「没有权限」；其他非 2xx → `WordPress 返回 <状态码>：<响应中的 message>`（响应不是 JSON 或没有 `message` 时只显示状态码）。`ctx.net.fetch` 的 `network` / `timeout` 错误必须按 `code` 转为中文「无法连接网络」/「请求超时」，原始 `message` 放入 `detail`，不得把英文诊断文本直接显示为卡片原因。错误作为异常抛出，由便捷发布显示（PB-3）。请求超时或 Worker 终止后，远端请求可能已经成功而插件无法得知；这种「结果未知」场景不保证绝对不重复，MVP 只通过宿主串行化、补偿记录与禁止自动并发重试降低风险。

## 设置页（E3）

`settings` 视图：账号列表（每行 `label` 与 `[删除]`）与「添加账号」（打开 D5）；不显示应用密码的存储方式。

## 测试

- 契约测试：Docker 中的 WordPress 5.6 与最新版，覆盖 WP-1 ~ WP-5 的验收标准（`docs/develop.md` §测试），含固定链接开 / 关两种站点配置。
- 单元测试（`ctx` 使用假实现）：站点地址规范化；`apiUrl` 两种模式的构造；分类按名称匹配（含 `per_page=100` 分页）与创建；有记录时更新、404 时新建；图片缓存命中时不重复上传。
- 写发布记录注入失败：发布以「已发布成功但写入失败」结束，不重复创建文章；下次发布先补写记录（补偿）。
- 同一篇文章发布到两个站点，两条记录互不串用（WP-4）。
- 复制出的文章带着原记录，再次发布更新同一篇 WordPress 文章；删去副本的记录后作为新文章发布（WP-4）。
