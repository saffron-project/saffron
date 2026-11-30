# appstate Spec

模块：`internal/appstate` · 需求：WS-1、UI-1、UI-2

## 职责

保存重启后需要恢复的界面状态。数据存于 `app_state` 表（`docs/specs/core/store.md`）。值的结构由前端定义（下表），Go 只做 JSON 存取，不解析。

## 状态项

| key | 结构（TypeScript） | 写入方 |
| --- | --- | --- |
| `library` | `{ path: string }`（绝对路径） | `shell`，打开文章库成功后 |
| `lastArticle` | `{ library: string; path: string; cursor: unknown }`；`cursor` 由编辑器插件给出，宿主不解析 | `editor-host`（`docs/specs/frontend/editor-host.md` §光标） |
| `layout` | `{ articleList: { open: boolean; width: number }; pluginArea: { width: number }; panels: { id: string; open: boolean; height: number }[]; sidebarOrder: string[] }` | `shell`（`docs/specs/frontend/shell.md` §布局状态） |

专注模式不保存，重启后总是常规布局。

## 接口（绑定）

```go
func (s *Service) Get(key string) (json.RawMessage, error) // 不存在返回 null
func (s *Service) Set(key string, value json.RawMessage) error
```

## 行为

- key 必须属于上表，否则返回 `invalid`；新增状态项需先更新本表。
- 无事件：状态只由主窗口读写。

## 测试

- 未写入时 `Get` 返回 `null`；`Set` 后返回相同 JSON。
- 未知 key 被拒绝。
