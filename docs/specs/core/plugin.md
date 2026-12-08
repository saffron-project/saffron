# plugin Spec

模块：`internal/plugin` · 需求：PL-1 ~ PL-3、UI-6、MK-1、MK-4、MK-7 · 界面：`docs/design.md` §E2

## 职责

发现内置与已安装插件、校验清单、记录启用状态与安装来源，处理安装 / 启停 / 卸载，提供插件私有存储（`ctx.storage` 的后端），并通过资源路由提供插件文件。插件代码的运行由前端 `plugin-host` 与 `editor-host` 负责。清单格式见 `docs/specs/packages/plugin-api.md` §清单。

## 来源

| 来源 | 位置 | 说明 |
| --- | --- | --- |
| 内置 | Go 包 `plugins`（`plugins/embed.go`）以 `go:embed` 内嵌各内置插件的 `saffron-plugin.json` 与 `dist/`，以及共享资源 `plugins/_shared/` | 可停用，不可卸载 |
| 已安装 | `<配置目录>/plugins/<id>/` | 可停用、可卸载 |

安装来源（`Origin`，MK-1）记录在 `plugins` 表的 `origin` / `origin_ref` 列：

| `Kind` | 含义 | `Ref` |
| --- | --- | --- |
| `builtin` | 内置插件 | 空 |
| `folder` | `InstallFromDir` 安装，或启动扫描发现的手工放入目录 | 空 |
| `official` / `community` | 经 `market` 从插件市场安装 | 空（按 id 在插件索引中查找） |
| `url` | 经 `market` 从 URL 安装 | 用户给出地址的规范化形式（GitHub 仓库地址或插件包直链） |

`_shared/` 只供内置插件引用（如两个主题插件共用的字体，`docs/specs/plugins/themes.md`），不是插件。

## 接口

绑定适配器 `plugin.Binding` 暴露下列方法（`docs/specs/core/app.md` §绑定）：

```go
type Info struct {
    ID        string          `json:"id"`       // 清单有效时为其 id；无效时为内置条目名或用户插件目录名
    Manifest  json.RawMessage `json:"manifest"` // 只有通过完整清单校验时非 null；非法 JSON 或结构不合法均为 null
    Source    string          `json:"source"`   // "builtin" | "user"
    Version   string          `json:"version"`  // 内置插件为应用版本号，已安装插件为清单 version；清单无效时为空（MK-1）
    Origin    Origin          `json:"origin"`
    Enabled   bool            `json:"enabled"`
    Removable bool            `json:"removable"` // 已安装插件为 true
    Locked    bool            `json:"locked"`    // 不能停用（唯一启用的编辑器插件）
    Error     string          `json:"error,omitempty"` // 清单无效时的原因；此时不可启用
}

type Origin struct {
    Kind string `json:"kind"` // 见 §来源
    Ref  string `json:"ref,omitempty"`
}

func (b *Binding) List() ([]Info, error)            // 按 plugins 表的启用顺序（installed_at）排列
func (b *Binding) SetEnabled(id string, enabled bool) error
func (b *Binding) InstallFromDir(absDir string) (Info, error)
func (b *Binding) Uninstall(id string) error

// 插件私有存储：ctx.storage 的后端；pluginId 由 plugin-host 按调用者填写，不接受跨插件访问
func (b *Binding) StorageGet(pluginID, key string) (json.RawMessage, error)    // 不存在返回 null
func (b *Binding) StorageAll(pluginID string) (map[string]json.RawMessage, error)
func (b *Binding) StorageSet(pluginID, key string, value json.RawMessage) error
func (b *Binding) StorageDelete(pluginID, key string) error
```

`Handler() http.Handler` 等内部方法在 `plugin.Service` 上，由 `app` 挂在 `/plugins/`。供 `market` 调用的内部方法（不注册为绑定，`docs/architecture.md` §Go 核心模块）：

```go
type Expect struct {
    ID      string // 非空时清单 id 必须相等
    Version string // 非空时清单 version 必须相等
}

func (s *Service) List() ([]Info, error)
func (s *Service) InstallStaged(absDir string, origin Origin, expect Expect) (Info, error) // 见 §市场安装
func (s *Service) SetOrigin(id string, origin Origin) error                                 // 只允许在 official 与 community 之间改写
func (s *Service) APIVersion() int                                                         // 支持的清单 apiVersion

func ValidateManifest(raw []byte) error // 纯函数：按 `docs/specs/packages/plugin-api.md` §清单 完整校验；market 在预览前预检，plugin 安装时仍重新校验
```

`Service` 构造时由 `app` 注入应用版本号（`docs/specs/core/app.md` §版本），用于内置插件的 `Version` 与清单 `minAppVersion` 校验。

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `plugin:changed` | `{id}` | 启用、停用、安装、卸载成功后 |

## 行为

### 启动扫描

- 内置插件：`plugins` 表中没有的插入为启用，`origin` 为 `builtin`；`version` 一律写应用版本号（内置清单中的 `version` 不参与显示与比较，MK-1），应用升级后随之更新；表中存在但程序已不再内置的删除。
- 已安装插件：目录存在但表中没有的视为手动放入，插入为停用，`origin` 为 `folder`；表中存在但目录缺失的删除。
- 清理安装残留：`<id>.installing/` 直接删除；`<id>.backup/` 在 `<id>/` 缺失时改名恢复为 `<id>/`，否则删除（见 §安装）。
- 清单校验失败的插件出现在 `List` 中并带 `Error`，有效状态一律视为停用；若数据库中仍为启用，启动扫描把它改为停用。`ID` 仍按内置条目名或用户插件目录名填充；非法 JSON 或结构不合法时 `Manifest` 均为 `null`。手工放入的用户插件目录名必须等于清单 id，否则也视为清单 / 安装布局错误，不可启用。插件 id 全局唯一；手工放入的目录与已注册的内置或用户插件 id 重复时忽略该目录，保留已注册插件，启动扫描不得因此失败。

### 启用与停用

- 停用后若没有任何已启用的编辑器插件，返回 `locked`（PL-3）；`List` 中对应插件的 `Locked` 为 `true`。是否编辑器插件按通过校验的 `type: 'editor'` 判断；清单类型与贡献点错位时该清单本身无效。
- 启停只改 `enabled`；界面的出现与消失由前端在收到 `plugin:changed` 后处理（`docs/specs/frontend/plugin-host.md` §停用）。

### 安装

1. 读取 `absDir/saffron-plugin.json` 并校验；失败返回 `invalid`，原因写入错误 `message`。
2. id 与内置插件相同：返回 `already_exists`。
3. 复制整个目录到 `<配置目录>/plugins/<id>.installing/`，完成后对目录 `fsync`。源目录中任何符号链接都按 `invalid` 拒绝，不跟随也不复制，避免资源路由越出插件目录。
4. 切换（同 id 的已安装插件视为升级）：
   1. 存在 `<id>/` 时先改名为 `<id>.backup/`；
   2. 把 `<id>.installing/` 改名为 `<id>/`；
   3. 删除 `<id>.backup/`。
   第 2 步失败时把 `<id>.backup/` 改回 `<id>/` 并返回 `io`；进程在切换中途被杀时由启动扫描按残留恢复（§启动扫描）。
5. 更新注册表：新安装为启用并记录当前 `installed_at`；升级保持原启用状态与首次安装时间，更新 `version` 与来源（`InstallFromDir` 写 `folder`，见 §来源；MK-7）。
6. 复制或切换中途失败时删除 `.installing` 目录，原版本不受影响。

### 市场安装

`InstallStaged` 供 `market` 安装已下载、校验并解压到暂存目录的插件包（`docs/specs/core/market.md` §下载、校验与解压）：

- 与 §安装 的第 1 ~ 6 步相同（含符号链接拒绝、`.installing` / `.backup` 切换与崩溃恢复），区别只有：第 1 步额外按 `Expect` 核对 id 与版本，不一致返回 `invalid`；第 5 步把来源写为传入的 `origin`。
- `plugin` 不发网络请求、不解析插件索引，也不判断版本新旧；是否允许降级由 `market` 决定（MK-8）。
- 成功后与 §安装 一样发出 `plugin:changed`；已启用插件的重新加载由前端按版本变化处理（`docs/specs/frontend/plugin-host.md` §加载 第 4 条、`docs/specs/frontend/editor-host.md` §加载编辑器插件）。

### 卸载

- 内置插件返回 `locked`。
- 删除插件目录与 `plugins` 表中的行；该插件的设置、`plugin_storage` 与钥匙串条目保留，重新安装后恢复。存储数据仅保留在表中；插件卸载后不可再经 API 访问，重新安装同 id 后恢复可访问。
- 卸载的插件正在启用时，先按停用处理（先发事件，再删除文件）。

### 插件私有存储

- 存于 `plugin_storage` 表（`docs/specs/core/store.md` §表结构），按 `pluginID` 隔离；`pluginID` 为空或当前未安装的插件 id 返回 `invalid`。
- 值必须是合法 JSON，且顶层值不得为 `null`（否则无法与「不存在」区分）；嵌套值中的 `null` 合法。单个值不超过 1 MB（按序列化后的 UTF-8 字节计），超出返回 `invalid`（卡片、账号与媒体缓存之外的用途不属于 MVP）。key 不能为空，不得超过 256 字节。

### 资源路由

- `/plugins/<id>/<路径>`：内置插件从内嵌文件提供，已安装插件从其目录提供；`/plugins/_shared/<路径>` 提供共享资源。
- 路径解码一次后拒绝绝对路径、`\`、`.`、`..` 段；已安装插件额外用 `EvalSymlinks` 判断最终目标必须仍在插件目录内。
- 按扩展名设置 `Content-Type`，`.js` / `.mjs` 为 `text/javascript`；插件资源统一返回 `Cache-Control: no-store`，避免升级后继续使用旧 Worker、编辑器或主题资源。
- 已停用插件的资源仍可访问（停用只影响加载）。

## 测试

- 首次启动插入全部内置插件为启用；内置插件增减与版本变化的同步。
- 停用唯一启用的编辑器插件返回 `locked`（PL-3）。
- 从文件夹安装、同 id 升级、与内置插件同 id 被拒绝；复制失败时旧版本完好。
- 来源：内置为 `builtin` 且 `Version` 等于注入的应用版本；文件夹安装与手工放入为 `folder`；`InstallStaged` 写入传入来源，升级保持 `enabled` 与 `installed_at`；`Expect` 的 id / 版本不一致被拒且旧版本完好；`SetOrigin` 拒绝改写非市场来源（MK-1、MK-4、MK-7）。
- 清单 `minAppVersion` 高于应用版本时清单无效、不可启用；开发构建（版本号含 `-dev` 后缀）视为最高版本。
- 切换中途崩溃的两种残留（只有 `.backup`、同时有 `.backup` 与正式目录）在启动扫描后恢复到一致状态。
- 目录内含逃逸符号链接的插件被拒绝安装。
- 卸载内置插件被拒绝；卸载已安装插件后目录与行被删除，设置与存储保留。
- 存储：增删查、`StorageAll`、跨插件隔离（插件 A 读不到插件 B 的 key）、非法 JSON 与超限被拒绝。
- 资源路由的越界拒绝（含符号链接逃逸）与 `Content-Type`。
- 清单不是合法 JSON 或结构不合法时 `List` 仍有稳定 `ID`、`Manifest` 为 `null`、`Error` 非空且不可启用；手工目录名与清单 id 不一致时不可启用。
