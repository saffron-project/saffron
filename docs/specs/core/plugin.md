# plugin Spec

模块：`internal/plugin` · 需求：PL-1 ~ PL-3、UI-6 · 界面：`docs/design.md` §E2

## 职责

发现内置与已安装插件、校验清单、记录启用状态，处理安装 / 启停 / 卸载，并通过资源路由提供插件文件。插件代码的运行由前端 `plugin-host` 与 `editor-host` 负责。清单格式见 `docs/specs/packages/plugin-api.md` §清单。

## 来源

| 来源 | 位置 | 说明 |
| --- | --- | --- |
| 内置 | Go 包 `plugins`（`plugins/embed.go`）以 `go:embed` 内嵌各内置插件的 `saffron-plugin.json` 与 `dist/`，以及共享资源 `plugins/_shared/` | 可停用，不可卸载 |
| 已安装 | `<配置目录>/plugins/<id>/` | 可停用、可卸载 |

`_shared/` 只供内置插件引用（如两个主题插件共用的字体，`docs/specs/plugins/themes.md`），不是插件。

## 接口（绑定）

```go
type Info struct {
    Manifest  json.RawMessage `json:"manifest"`
    Source    string          `json:"source"`    // "builtin" | "user"
    Enabled   bool            `json:"enabled"`
    Removable bool            `json:"removable"` // 已安装插件为 true
    Locked    bool            `json:"locked"`    // 不能停用（唯一启用的编辑器插件）
    Error     string          `json:"error,omitempty"` // 清单无效时的原因；此时不可启用
}

func (s *Service) List() ([]Info, error)            // 按 plugins 表的启用顺序（installed_at）排列
func (s *Service) SetEnabled(id string, enabled bool) error
func (s *Service) InstallFromDir(absDir string) (Info, error)
func (s *Service) Uninstall(id string) error
```

非绑定：`Handler() http.Handler`，由 `app` 挂在 `/plugins/`。

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `plugin:changed` | `{id}` | 启用、停用、安装、卸载成功后 |

## 行为

### 启动扫描

- 内置插件：`plugins` 表中没有的插入为启用；版本变化时更新 `version`；表中存在但程序已不再内置的删除。
- 已安装插件：目录存在但表中没有的视为手动放入，插入为停用；表中存在但目录缺失的删除。
- 清单校验失败的插件出现在 `List` 中并带 `Error`，不能启用。

### 启用与停用

- 停用后若没有任何已启用的编辑器插件，返回 `locked`（PL-3）；`List` 中对应插件的 `Locked` 为 `true`。
- 启停只改 `enabled`；界面的出现与消失由前端在收到 `plugin:changed` 后处理（`docs/specs/frontend/plugin-host.md` §停用）。

### 安装

1. 读取 `absDir/saffron-plugin.json` 并校验；失败返回 `invalid`，原因写入 `Message`。
2. id 与内置插件相同：返回 `already_exists`。
3. 复制整个目录到 `<配置目录>/plugins/<id>.installing/`，完成后替换 `<id>/`（同 id 的已安装插件视为升级），再更新表：新安装为启用，升级保持原启用状态。
4. 复制中途失败时删除 `.installing` 目录，原版本不受影响。

### 卸载

- 内置插件返回 `locked`。
- 删除插件目录与 `plugins` 表中的行；该插件的设置、`plugin_storage` 与钥匙串条目保留，重新安装后恢复。
- 卸载的插件正在启用时，先按停用处理（先发事件，再删除文件）。

### 资源路由

- `/plugins/<id>/<路径>`：内置插件从内嵌文件提供，已安装插件从其目录提供；`/plugins/_shared/<路径>` 提供共享资源。
- 拒绝越界路径；按扩展名设置 `Content-Type`，`.js` / `.mjs` 为 `text/javascript`。
- 已停用插件的资源仍可访问（停用只影响加载）。

## 测试

- 首次启动插入全部内置插件为启用；内置插件增减与版本变化的同步。
- 停用唯一启用的编辑器插件返回 `locked`（PL-3）。
- 从文件夹安装、同 id 升级、与内置插件同 id 被拒绝；复制失败时旧版本完好。
- 卸载内置插件被拒绝；卸载已安装插件后目录与行被删除，设置保留。
- 资源路由的越界拒绝与 `Content-Type`。
