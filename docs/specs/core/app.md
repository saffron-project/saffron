# app Spec

模块：`main.go`、`internal/app` · 需求：SV-1、UI-6、NF-2、NF-5 · 架构：`docs/assets/architecture/modules.html` 图 3、图 7、图 8 · 待验证：`docs/architecture.md` §待验证 SP-4、SP-5

## 职责

创建并装配全部服务，注册 Wails 绑定与资源路由，管理主窗口与外置插件窗口，处理启动与退出。

## 配置目录

- `<os.UserConfigDir()>/Saffron/`；环境变量 `SAFFRON_CONFIG_DIR` 可覆盖，供测试与端到端测试使用。
- 内容见 `docs/architecture.md` §用户配置目录。日志写入 `logs/saffron.log`（`log/slog` 文本格式），超过 5 MB 轮转，保留 3 份。

## 启动

1. 单实例：使用 Wails 的单实例选项；再次启动时聚焦已有主窗口，不启动第二个进程（避免两个进程同时写同一文章与数据库）。
2. 打开 `store`；失败按 `docs/specs/core/store.md` §行为 处理。
3. 构造服务：`settings`、`appstate`、`plugin`（执行启动扫描）、`platform`、`workspace`、`document`、`history`、`netproxy`，注入依赖（依赖方向见 `docs/assets/architecture/modules.html` 图 2）。
4. 注册资源路由：`/plugins/` → `plugin.Handler()`，`/library/` → `workspace.Handler()`；其余为前端构建产物。
5. 创建主窗口并加载 `/`。文章库的恢复由前端读取 `appstate` 后调用 `workspace.Open` 完成。
6. 启动耗时打点（NF-2）：进程启动、窗口创建、前端报告「文章可输入」（前端调用 `MarkReady`）三个时刻写入日志。

## 接口（绑定）

```go
type WindowInfo struct {
    WindowID string `json:"windowId"`
    PluginID string `json:"pluginId"`
    ViewID   string `json:"viewId"`
}

func (a *App) OpenPluginWindow(pluginID, viewID, title string) (WindowInfo, error) // 已存在则聚焦并返回
func (a *App) ClosePluginWindow(windowID string) error
func (a *App) FlushDone()  // 前端完成退出前保存
func (a *App) MarkReady()  // 前端报告文章可输入
```

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `app:flush` | `{}` | 主窗口即将关闭，要求前端立即保存 |
| `app:plugin-window-closed` | `WindowInfo` | 外置窗口被关闭（用户关闭或 `ClosePluginWindow`） |

## 外置插件窗口（UI-6）

- 每个 `(pluginID, viewID)` 最多一个窗口；地址为 `/?window=plugin&plugin=<id>&view=<viewId>`，前端据此只渲染该插件视图（`docs/specs/frontend/shell.md` §外置窗口）。
- 默认尺寸 420 × 640，最小 320 × 400；位置与尺寸不保存。
- 视图树与用户操作在窗口之间通过 Wails 事件传递（`docs/specs/frontend/plugin-host.md` §视图），`app` 不解析其内容。

## 退出（SP-4）

1. 拦截主窗口关闭与 `Mod+Q`，发出 `app:flush`。
2. 等待前端调用 `FlushDone`，最多 3 秒。
3. 关闭全部外置窗口，退出进程。

## 顶栏（SP-5）

顶栏由前端绘制（`docs/design.md` §全局交互），窗口控制按钮保留系统样式：macOS 使用透明标题栏并保留红绿灯，Windows / Linux 的具体方式由 SP-5 决定。

## 测试

- `SAFFRON_CONFIG_DIR` 生效，所有文件只写在该目录下（NF-5）。
- 同一 `(pluginID, viewID)` 重复打开只产生一个窗口；关闭时发出 `app:plugin-window-closed`。
- 退出流程：前端按时调用 `FlushDone` 时立即退出；不调用时 3 秒后退出（端到端测试）。
