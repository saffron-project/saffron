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
    Params  map[string]any `json:"params,omitempty"` // 用户提示参数，如 {"limitMB":20}
}

func New(code Code, msg string) *Error
func Wrap(code Code, msg string, err error) *Error // Detail 取 err.Error()
func CodeOf(err error) Code                         // 非 *Error 返回 internal
```

`(*Error).Error()` 返回结构体的 JSON 序列化（`{"code":...,"message":...}`），保证无论前端从哪个字段取错误都能拿到完整结构。

## 传递到前端的形式

Wails v3 中绑定方法返回错误时，前端得到一个 rejected `RuntimeError`：`message` 为 Go 侧 `err.Error()` 的字符串，序列化后的 Go 错误对象在 `error.cause` 中。前端不直接解析错误，一律经 `bridge` 转换（`docs/specs/frontend/bridge.md` §错误）。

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

错误码的唯一权威清单在本表；每个码对应的中文提示见 `docs/specs/frontend/i18n.md` §错误提示。新增错误码时先更新本表，再在 i18n 中补文案。

## 测试

- `Wrap` 保留原始错误信息；`errors.As` 可取出 `*Error`。
- `Error()` 的输出可解析回相同结构。
- `CodeOf` 对普通 `error` 返回 `internal`。
