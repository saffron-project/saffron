# apperr Spec

模块：`internal/apperr`

## 职责

为所有 Go 服务提供统一的错误类型与错误码，使前端能按错误码给出中文提示（NF-6），并保留原始信息供「详情」查看（SV-2、D7）。

## 接口

```go
type Code string

type Error struct {
    Code    Code   `json:"code"`
    Message string `json:"message"` // 英文，供日志与「详情」
    Detail  string `json:"detail,omitempty"` // 原始错误，如系统调用返回的信息
}

func (e *Error) Error() string
func New(code Code, msg string) *Error
func Wrap(code Code, msg string, err error) *Error // Detail 取 err.Error()
func CodeOf(err error) Code                         // 非 *Error 返回 Internal
```

绑定方法返回的 `error` 一律为 `*Error`；Wails 把它序列化为 JSON 字符串交给前端，由 `bridge` 解析（`docs/specs/frontend/bridge.md`）。

## 错误码

| Code | 含义 |
| --- | --- |
| `invalid` | 参数不合法（路径格式、记录字段、设置值等） |
| `not_found` | 文件、插件、设置项等不存在 |
| `already_exists` | 同名文件 / 文件夹 / 插件已存在 |
| `outside_library` | 路径越出文章库，或未打开文章库 |
| `conflict` | 文章在 Saffron 外被修改，保存被拒绝（WS-5） |
| `io` | 文件读写失败（权限、磁盘满、被占用等） |
| `network` | 网络请求失败（无法连接、TLS 错误等） |
| `timeout` | 请求或操作超时 |
| `unsupported` | 当前平台不支持该操作 |
| `locked` | 操作被规则禁止（如停用唯一的编辑器插件、卸载内置插件） |
| `internal` | 其他未预期的错误 |

新增错误码时同步更新 `docs/specs/frontend/i18n.md` 中的错误提示。

## 测试

- `Wrap` 保留原始错误信息；`errors.As` 可取出 `*Error`。
- `CodeOf` 对普通 `error` 返回 `internal`。
- JSON 序列化字段名与上表一致。
