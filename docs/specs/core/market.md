# market Spec

模块：`internal/market` · 需求：MK-2 ~ MK-10、MK-12 · 界面：`docs/design.md` §E2、§E4、§E5、§D8、§D9 · 架构：`docs/architecture.md` §Go 核心模块、§插件市场

## 职责

获取并缓存插件索引，解析从 URL 安装的来源，下载插件包并校验、解压到暂存目录，再交给 `plugin` 安装；检查与执行更新。`market` 不写插件目录、不写 `plugins` 表，插件的安装、切换、来源记录都由 `plugin` 完成（`docs/specs/core/plugin.md` §市场安装）。

## 插件索引

插件索引由插件索引仓库 `saffron-project/saffron-plugins`（用户确认）的 CI 生成，客户端只读取。

- 地址：编译期常量 `IndexURL`，当前值为 `https://saffron-project.github.io/saffron-plugins/index.json`；环境变量 `SAFFRON_MARKET_INDEX` 可覆盖，供测试与端到端测试使用。只接受 https；测试中允许 `http://127.0.0.1` / `http://localhost`。
- 格式（`schema` 不认识时返回 `invalid`，不使用其内容）：

```ts
interface Index {
  schema: 1;
  generatedAt: string;            // RFC 3339
  plugins: IndexPlugin[];
}

interface IndexPlugin {
  id: string;                     // 与清单 id 规则相同
  name: string;
  author: string;                  // 必须非空，CI 拒绝缺少 author 的登记
  description: string;            // 纯文本，不超过 200 字符
  type: 'editor' | 'publish' | 'feature' | 'theme';
  repository: string;             // https://github.com/<owner>/<repo>
  official: boolean;              // 由 CI 按 repository 的 owner 是否为 saffron-project 计算，不接受登记文件自报
  versions: IndexVersion[];       // 按版本从新到旧，CI 最多保留最近 10 个
}

interface IndexVersion {
  version: string;                // semver，与包内清单 version 相同
  apiVersion: number;             // 与包内清单 apiVersion 相同
  minAppVersion: string;          // 包内清单 minAppVersion，缺省时 CI 写 "0.0.0"
  url: string;                    // 插件包下载地址（GitHub Release asset），https
  sha256: string;                 // 小写十六进制
  size: number;                   // 字节
  publishedAt: string;            // RFC 3339
  readme?: {                      // 该版本的 README；插件没有 README 时省略（MK-3）
    url: string;                  // https，与插件索引同处托管
    sha256: string;
    size: number;                 // 不超过 512 KB
  };
}
```

- README：CI 取插件包根目录的 `README.md`（不区分大小写），没有时取仓库在该 Release 标签下的根目录 README；把其中的相对链接与相对图片地址改写为该标签下的绝对 https 地址（链接指向 GitHub 页面，图片指向 raw 文件），然后与插件索引一同托管。客户端不做任何地址改写。
- 登记文件、CI 校验项与收录流程见 MK-9；CI 在每次合并与每日定时任务中重新生成索引。插件索引仓库的实现不在本仓库，其 Spec 由该仓库维护，必须与本节格式一致。

## 接口

```go
type Package struct {
    Version       string `json:"version"`
    APIVersion    int    `json:"apiVersion"`
    MinAppVersion string `json:"minAppVersion"`
    PublishedAt   string `json:"publishedAt"`
    Size          int64  `json:"size"`
}

type Entry struct {
    ID          string   `json:"id"`
    Name        string   `json:"name"`
    Author      string   `json:"author"`
    Description string   `json:"description"`
    Type        string   `json:"type"`
    Repository  string   `json:"repository"`
    Official    bool     `json:"official"`
    Latest      *Package `json:"latest"`               // 最新兼容版本；没有兼容版本时为 null（MK-4「不兼容」）
    Installed   string   `json:"installed,omitempty"`  // 已安装版本；未安装为空
    State       string   `json:"state"`                // "none" | "installed" | "update" | "incompatible"
}

type Catalog struct {
    Entries   []Entry `json:"entries"`
    FetchedAt string  `json:"fetchedAt"` // 该份索引成功获取的时间
    Stale     bool    `json:"stale"`     // 为 true 表示返回的是缓存，本次刷新失败或尚未刷新
}

type Preview struct {
    Token     string `json:"token"`     // 单次有效，10 分钟过期
    ID        string `json:"id"`
    Name      string `json:"name"`
    Version   string `json:"version"`
    Author    string `json:"author"`
    Source    string `json:"source"`    // 规范化后的地址，用于显示
    Installed string `json:"installed,omitempty"`
}

type Update struct {
    ID      string `json:"id"`
    From    string `json:"from"`
    To      string `json:"to"`
    Notify  bool   `json:"notify"`   // 该 (id, To) 是否首次被发现，供 MK-6 的通知去重
}

type CheckResult struct {
    Updates   []Update `json:"updates"`
    CheckedAt string   `json:"checkedAt"`
    Skipped   bool     `json:"skipped"` // auto 检查且距上次成功检查不足 24 小时，未发请求
}

func (b *Binding) Catalog(refresh bool) (Catalog, error)       // refresh 为 false 时有缓存即返回缓存
func (b *Binding) Install(id string) (plugin.Info, error)      // 从插件市场安装，或把市场来源的插件更新到最新兼容版本（E4、E5）
func (b *Binding) Update(id string) (plugin.Info, error)       // 按已安装插件的来源执行更新（E2）
func (b *Binding) Resolve(rawURL string) (Preview, error)      // D8 第一步：下载、校验并暂存
func (b *Binding) InstallPreview(token string) (plugin.Info, error) // D8 第二步：安装 Resolve 暂存的那个包
func (b *Binding) DiscardPreview(token string) error          // 取消 D8 时清理暂存
func (b *Binding) Readme(id string) (string, error)            // 最新兼容版本的 README 原文（Markdown）；没有 README 时返回空字符串（MK-3）
func (b *Binding) CheckUpdates(auto bool) (CheckResult, error)
func (b *Binding) Updates() ([]Update, error)                  // 上次检查结果中仍然有效的更新，不发请求
```

`Service` 由 `app` 构造，注入 `*plugin.Service`、应用版本号（`docs/specs/core/app.md` §版本）、`plugin` 支持的 `apiVersion` 与配置目录；HTTP 客户端可替换，便于测试。

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `market:updates` | `{count, notify: string[]}` | 每次 `CheckUpdates` 完成（含 `Skipped`）以及 `Install` / `Update` / `InstallPreview` 成功后；`notify` 为本次首次发现的插件 id |

## 行为

### 索引获取与缓存

- 成功获取的原始索引写入 `<配置目录>/market/index.json`（临时文件 + rename），同时记下 `ETag`；再次获取带 `If-None-Match`，304 视为成功且刷新 `FetchedAt`。
- `Catalog(false)`：有缓存直接返回（`Stale: true`）；无缓存则同步获取。`Catalog(true)`：同步获取；失败时有缓存则返回缓存并 `Stale: true`、不返回错误，无缓存才返回错误（MK-2）。前端先 `Catalog(false)` 显示，再 `Catalog(true)` 刷新。
- 索引响应不超过 10 MB；单个条目字段不合法（id 不合规则、url 非 https、sha256 不是 64 位十六进制等）时只丢弃该条目并写日志，不让整份索引失败。

### README（MK-3）

- `Readme(id)` 取 `Latest` 对应版本的 `readme`；条目不存在返回 `not_found`，没有兼容版本或该版本没有 README 时返回空字符串。
- 按 §下载、校验与解压 第 1 条的网络规则下载；超过 512 KB 中止，不是合法 UTF-8 时拒绝，二者都返回 `invalid` + `{reason: "readme"}`；SHA-256 不一致返回 `invalid` + `{reason: "checksum"}`。
- 成功后缓存到 `<配置目录>/market/readme/<id>@<version>.md`，同一版本再次查看直接读缓存；更新检查时删除不再是任何插件 `Latest` 的缓存文件。
- `market` 只返回原文，不解析 Markdown；安全渲染由前端负责（`docs/specs/frontend/shell.md` §设置页、`docs/specs/packages/markdown.md` §转 HTML）。

### 兼容与版本比较

- 兼容：`apiVersion` 等于 `plugin` 支持的版本，且 `minAppVersion` ≤ 应用版本。开发构建（版本号含 `-dev` 后缀）在比较时视为最高版本，使开发中插件不因 `minAppVersion` 被拒。`Latest` 取兼容版本中最新者。
- 版本比较按 semver 2.0.0 优先级实现为包内的小函数，不引入依赖；不合法的版本串视为不兼容。
- `State`：未安装且有兼容版本为 `none`；已安装且 `Latest` 高于已安装版本为 `update`；已安装其他情况为 `installed`；未安装且无兼容版本为 `incompatible`。插件索引中的 id 与内置插件相同时该条目被忽略（MK-1：内置插件只随应用升级）。

### 下载、校验与解压

1. 只允许 https；跟随重定向最多 10 次，重定向目标也必须是 https。代理由装配根注入的共享 transport 决定：全局代理设置 > 环境变量（NET-1，规则见 `docs/specs/core/netproxy.md`）。下载超时 120 秒。
2. 边下载边计算 SHA-256 并计数；超过 50 MB 立即中止，返回 `invalid` 且 `params` 带 `{limitMB: 50}`（MK-10）。下载写入 `<配置目录>/market/staging/<随机名>.zip`。
3. 来自索引的包：大小与 SHA-256 必须与 `IndexVersion` 一致，否则返回 `invalid`，`params` 带 `{reason: "checksum"}`。
4. 用 `archive/zip` 解压到 `<配置目录>/market/staging/<随机名>/`：拒绝绝对路径、含 `\`、`..` 段、符号链接条目以及解压后越出暂存目录的条目；文件数超过 5000 或解压后累计超过 200 MB 立即中止（`invalid`，`params` 带 `{limitFiles: 5000}` 或 `{limitMB: 200}`）；根目录必须直接含 `saffron-plugin.json`，否则 `invalid`，`params` 带 `{reason: "layout"}`。
5. 解压结果交给 `plugin.Service.InstallStaged`（§安装）；无论成败，返回前删除本次的 zip 与解压目录。

### 安装（MK-4）

- `Install(id)`：从当前缓存的索引找到条目与 `Latest`；条目不存在返回 `not_found`，无兼容版本返回 `unsupported`。下载校验后调用 `InstallStaged(dir, Origin{Kind: official|community}, Expect{ID: id, Version: Latest.Version})`。
- 同一插件 id 的安装 / 更新串行执行；同一时刻对同一 id 的第二个请求返回 `locked`。

### 从 URL 安装（MK-5）

- 规范化形式：去掉末尾的 `/` 与 `.git` 后缀，host 小写，丢弃 query 与 fragment；存储与显示都用规范化形式。
- `Resolve`：
  - `https://github.com/<owner>/<repo>`（可带末尾 `/` 或 `.git`）：调用 GitHub REST `GET /repos/<owner>/<repo>/releases/latest`（不带凭据），取第一个名称以 `.zip` 结尾且 `content_type` 为 zip 的 asset；没有 Release 或没有 zip asset 返回 `not_found`。GitHub 返回 403 / 429 时返回 `network`，`params` 带 `{reason: "rate_limited"}`。
  - 其他 https 地址：视为插件包直链。
  - 下载、解压、读取并按 `docs/specs/packages/plugin-api.md` §清单 校验清单；id 与内置插件相同返回 `already_exists`。成功后保留暂存的 zip 与解压目录，记录 zip 的 SHA-256，生成 `Token` 并返回清单中的名称、id、版本、作者与已安装版本。
- `InstallPreview(token)`：token 不存在或过期返回 `not_found`；重新计算暂存 zip 的 SHA-256，与 `Resolve` 时一致才继续，并且**从该 zip 重新解压到全新目录**后调用 `InstallStaged(新目录, Origin{Kind: "url", Ref: 规范化地址}, Expect{ID, Version})`，不复用预览时解压的目录——zip 或解压目录任一被篡改都无法影响安装结果，保证安装的是预览的包。
- 暂存的 token 在过期、`DiscardPreview`、安装完成或进程退出时清理；启动时删除 `market/staging/` 下的全部残留。

### 更新检查与更新（MK-6 ~ MK-8）

- 单个插件来源的检查失败（网络错误、限流等）只跳过该插件，不影响其他插件与索引来源的检查；只要索引刷新或任一来源检查成功即视为成功检查并刷新「上次成功检查时间」。全部失败时返回 `network` 错误，不更新该时间。
- 检查对象：`plugin.Service.List()` 中来源为 `official` / `community` 的插件按插件索引比较；来源为 `url` 且 `Ref` 是 GitHub 仓库地址的，按该仓库 latest release 比较（读取包内清单版本需要下载，因此只比较 release `tag_name` 去掉前缀 `v` 后的 semver，真正更新时再以包内清单为准）；`url` 直链与 `folder` 来源不检查（MK-8）。
- `CheckUpdates(true)`：距上次**成功**检查不足 24 小时时 `Skipped: true`，返回上次结果，不发请求。`CheckUpdates(false)` 总是检查。检查先刷新插件索引（同 `Catalog(true)`）。
- 检查时若插件索引中的 `official` 与已记录来源不同，调用 `plugin.Service.SetOrigin` 改为最新的官方 / 社区来源（MK-1）。插件已从索引移除时不改来源，也不产生更新（MK-8）。
- 上次成功检查时间、上次结果、已通知过的 `(id, version)` 集合**持久化**存于 `<配置目录>/market/state.json`（重启后仍有效，避免每次启动重复通知同一版本）；只有首次发现的 `(id, To)` 的 `Notify` 为 `true`（MK-6 去重）。`Skipped: true` 时返回上次结果，`Notify` 全部为 `false`。
- `Update(id)`：市场来源等同 `Install(id)`；GitHub 仓库来源在内部按 `Ref` 下载该仓库 latest Release 的 zip、解压并读取包内清单版本，**包内版本不高于已安装版本时返回 `invalid` 且不安装**；高于时才调用 `InstallStaged`，`Expect` 带已安装 id 与包内版本。更新不经前端预览（用户已在更新按钮上确认）。直链与本地文件夹来源返回 `unsupported`。
- 新版本不高于已安装版本时不视为更新。更新检查只比较 release tag，真正的更新以包内清单为准；二者可能不一致，因此检查后点击更新仍可能得到「没有更新」类错误，属预期行为。

## 错误

全部使用 `docs/specs/core/apperr.md` 的既有错误码，不新增码；区分原因放在 `params.reason`，文案见 `docs/specs/frontend/i18n.md` §插件市场：

| 情况 | 码 | params |
| --- | --- | --- |
| 非 https 地址 | `invalid` | `{reason: "https"}` |
| 校验和不一致 | `invalid` | `{reason: "checksum"}` |
| 包布局或清单不合法 | `invalid` | `{reason: "layout"}` 或 `{reason: "manifest"}` |
| README 过大或不是 UTF-8 | `invalid` | `{reason: "readme"}` |
| 超过 MK-10 上限 | `invalid` | `{limitMB}` 或 `{limitFiles}` |
| 找不到插件、Release 或插件包 | `not_found` | — |
| 没有兼容版本 | `unsupported` | — |
| 与内置插件同 id | `already_exists` | — |
| 连接失败、GitHub 限流 | `network` | 限流时 `{reason: "rate_limited"}` |
| 超时 | `timeout` | — |

错误与日志中的 URL 按 `docs/specs/core/netproxy.md` §行为 的同一规则脱敏。日志记录插件 id、主机名、版本、字节数与耗时。

## 测试

用 `httptest`（TLS）作为插件索引、GitHub API 与包下载服务，`plugin` 使用真实 `Service` 与临时配置目录。

- 索引：正常解析；`schema` 未知被拒；单个非法条目被丢弃而其他条目可用；ETag / 304；刷新失败时返回缓存且 `Stale`；无缓存时失败返回错误（MK-2）。
- 兼容：`apiVersion` 不同、`minAppVersion` 高于应用版本、prerelease 排序、非法版本串；与内置插件同 id 的条目被忽略（MK-4）。
- 下载：SHA-256 或大小不一致被拒且已安装版本不变；超过 50 MB 中途中止；非 https 重定向被拒（MK-4、MK-10）。
- README：返回原文并缓存；没有 README 返回空字符串；超过 512 KB、SHA-256 不一致、非 UTF-8 被拒（MK-3）。
- 解压：zip slip（`../`）、绝对路径、符号链接条目、文件数与解压总量超限、清单不在根目录，均被拒且插件目录无变化（MK-10）。
- URL：GitHub 仓库地址解析到 latest release 的 zip asset；无 Release、无 zip、限流的错误；直链；预览后 token 安装的包与预览一致，暂存被篡改时拒绝；token 过期（MK-5）。
- 更新：官方 / 社区按索引、GitHub URL 按 release、直链与文件夹不检查；24 小时节流；`Notify` 去重；索引中官方标记变化时来源同步；索引移除后不提示（MK-6、MK-8）。
- 同一 id 并发安装返回 `locked`；启动时清理 `market/staging/` 残留。
- 端到端：Playwright 驱动 Wails server 构建，`SAFFRON_MARKET_INDEX` 指向本地服务，验证 E4 安装后插件立即启用、E2 更新后 Worker 插件以新版本重载（MK-4、MK-7）。

## 待定

- 插件索引的签名：当前信任 https 与索引仓库的维护流程，不对索引另做签名。
