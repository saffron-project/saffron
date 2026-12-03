# platform Spec

模块：`internal/platform` · 需求：WS-3、WP-1、CP-1、PB-1、PH-2、NF-1 · 验证结论：`docs/architecture.md` §架构验证 SP-3

## 职责

封装各操作系统的能力，其他模块不直接调用系统 API。按平台分文件实现（`*_darwin.go` / `*_windows.go` / `*_linux.go`），对外是同一个接口，便于测试时替换为假实现。

## 接口

```go
type Platform interface {
    OS() string // "darwin" | "windows" | "linux"

    SecretGet(pluginID, key string) (string, bool, error)
    SecretSet(pluginID, key, value string) error
    SecretDelete(pluginID, key string) error

    Trash(absPath string) error
    Reveal(absPath string) error

    WriteClipboard(c Clipboard) error
    OpenExternal(url string) error

    PickFolder(title string) (string, error)                 // 取消返回 ""
    PickFiles(opts PickFilesOptions) (PickFilesResult, error) // 取消返回空；直接返回内容，选中的文件可在文章库外
}

type SecretValue struct {
    Value string `json:"value"`
    Found bool   `json:"found"`
}

type Clipboard struct {
    Text string `json:"text"`
    HTML string `json:"html,omitempty"`
}

type PickedFile struct {
    Name string `json:"name"` // 文件名，不含路径
    Data []byte `json:"data"` // 绑定中为 base64；单个文件不超过 20 MB
}

type SkippedFile struct {
    Name   string `json:"name"`
    Reason string `json:"reason"` // "too_large" | "unreadable"
}

type PickFilesOptions struct {
    Title    string   `json:"title"`
    Exts     []string `json:"exts,omitempty"` // 如 ["png","jpg"]
    Multiple bool     `json:"multiple"`
}

type PickFilesResult struct {
    Files   []PickedFile `json:"files"`
    Skipped []SkippedFile `json:"skipped,omitempty"` // 如超过 20 MB；取消时 files 与 skipped 均为空数组
}
```

绑定适配器 `platform.Binding` 只暴露 `OS`、`WriteClipboard`、`OpenExternal`、`PickFolder`、`PickFiles` 以及：

```go
func (b *Binding) SecretGet(pluginID, key string) (SecretValue, error) // 单返回值，避免多返回值序列化歧义
func (b *Binding) SecretSet(pluginID, key, value string) error
func (b *Binding) SecretDelete(pluginID, key string) error
```

`Trash` 与 `Reveal` 只在 `platform.Platform` 接口上、经 `workspace` 调用，以保证路径在文章库内（`docs/specs/core/app.md` §绑定）。

## 行为

| 能力 | 实现 | 说明 |
| --- | --- | --- |
| 钥匙串 | `zalando/go-keyring`；服务名 `Saffron`，账户名 `<插件 id>/<key>` | 值不写入日志；Linux 没有 Secret Service 时返回 `unsupported`，插件提示用户（WP-1） |
| 回收站 | macOS `NSFileManager trashItemAtURL`；Windows `SHFileOperationW` + `FOF_ALLOWUNDO`；Linux 优先 `gio trash`，不可用时按 freedesktop Trash 规范移动 | 不支持回收站的位置返回 `unsupported`，不改为直接删除（WS-3）。`SHFileOperationW` 虽已被 Microsoft 标记为 deprecated，但仍受支持；这里只用于“单个路径送入回收站”的窄场景，避免为 COM `IFileOperation` 引入额外依赖，若未来被移除再在同一接口后替换实现 |
| 在文件管理器中显示 | macOS `NSWorkspace activateFileViewerSelectingURLs`，Windows `explorer /select,`，Linux D-Bus `org.freedesktop.FileManager1.ShowItems`，失败时返回 `unsupported`，不冒充选中成功 | — |
| 剪贴板 | macOS `NSPasteboardTypeHTML` + `NSPasteboardTypeString`；Windows `CF_HTML` + `CF_UNICODETEXT`；Linux GTK4 `GdkClipboard` 同时提供 `text/html` 与 `text/plain`；同时写入纯文本与 HTML（CP-1） | 只有 `Text` 时写纯文本；不依赖需要用户激活的浏览器 Clipboard API |
| 打开链接 | Wails 的浏览器 API | 只允许 `http`、`https`、`mailto`，其他返回 `invalid`（PH-2、PB-1） |
| 文件选择框 | Wails 的对话框 API | 单文件超过 20 MB 时跳过并列入 `skipped`（`reason: "too_large"`），其余文件照常；选中后无法读取的文件列入 `unreadable`，系统对话框或读取流程本身不可恢复时才返回错误（NF-7） |

## 测试

- 单元测试使用假实现 `platform/fake`，供其他模块的测试注入。
- 真实实现按 `docs/develop.md` §测试 的原生冒烟清单在三个平台验证：钥匙串存取、回收站、在文件管理器中选中、HTML 剪贴板粘贴到富文本编辑器、外部链接。
- `OpenExternal` 拒绝 `file:`、`javascript:` 等协议。
