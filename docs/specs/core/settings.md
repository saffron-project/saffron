# settings Spec

模块：`internal/settings` · 需求：UI-5、UI-7、ED-7、PL-5、MK-6、NET-1 · 界面：`docs/design.md` §E1、§E3

## 职责

读写核心设置与各插件设置，写入后立即广播，使所有窗口无需重启即生效（UI-7）。数据存于 `settings` 表（`docs/specs/core/store.md`）。

## 核心设置项

| key | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `theme` | string | `"system"` | `"system"`（跟随系统）或 `<插件 id>/<主题 id>`（PL-5） |
| `editor` | string | `"saffron.editor"` | 当前编辑器插件 id（ED-7） |
| `statusBar.visible` | bool | `true` | 是否显示底栏（UI-5） |
| `plugins.autoCheckUpdates` | bool | `true` | 启动后自动检查插件更新（MK-6，E1「自动检查更新」） |
| `network.proxy` | object | `{"mode":"inherit"}` | 全局代理（NET-1）；结构与规则见 `docs/specs/core/proxyconfig.md` |

「当前文章库」显示在 E1 中，但属于界面状态，存于 `appstate`（`docs/specs/core/appstate.md`）。E1 的「更新」区域不是设置项：更新状态由 `app` 模块的 updater 提供，不写入 `settings`。

插件设置项的声明方式见 `docs/specs/packages/plugin-api.md` §设置项；插件设置的默认值由 `plugin-host` 按清单补齐，Go 侧不解析插件的设置声明。

## 接口（绑定）

```go
type Service struct{ /* store.KV */ }

func (s *Service) Get(scope, key string) (json.RawMessage, bool, error)    // 非绑定服务方法；装配根可注入给需要读取当前设置的服务
func (b *Binding) GetAll(scope string) (map[string]json.RawMessage, error) // scope: "core" 或插件 id；core 补齐默认值
func (b *Binding) Set(scope, key string, value json.RawMessage) error
func (b *Binding) Reset(scope, key string) error                          // 删除，回到默认值
```

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `settings:changed` | `{scope, key, value}`（`Reset` 后 `value` 为默认值或 `null`） | `Set` / `Reset` 写入成功后，广播到所有窗口 |

## 行为

- `scope` 为 `core` 时校验 key 属于上表、值类型匹配，否则返回 `invalid`；`theme` 与 `editor` 的值是否对应已启用插件由前端校验，Go 只校验格式；`network.proxy` 按 `docs/specs/core/proxyconfig.md` 校验。
- 插件 scope 不校验 key 与值类型，只校验 JSON 合法。
- 插件卸载时不删除其设置，重新安装后恢复（`docs/specs/core/plugin.md` §卸载）。

## 测试

- 未写入时 `GetAll("core")` 返回全部默认值。
- `Set` 后 `GetAll` 返回新值并发出 `settings:changed`。
- core scope 的未知 key、错误类型被拒绝；`network.proxy` 的非法 mode、非法代理地址与非法绕过列表被拒绝。
- `Reset` 后回到默认值并发出事件。
