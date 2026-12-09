# proxyconfig Spec

模块：`internal/proxyconfig` · 需求：NET-1、NET-2

## 职责

代理解析、校验、优先级选择与自定义绕过规则。该模块只处理纯数据，不读写设置、不保存状态、不直接发网络请求。

## 接口

```go
const SettingKey = "network.proxy"

type Config struct {
    Mode    string `json:"mode"`              // "inherit" | "direct" | "custom"
    URL     string `json:"url,omitempty"`
    NoProxy string `json:"noProxy,omitempty"`
}

func ParseJSON(raw json.RawMessage) (Config, error)
func Validate(c Config) error
func Choose(target *url.URL, configs ...*Config) (proxy *url.URL, decided bool, err error)
func Bypassed(noProxy string, target *url.URL) bool
```

## 行为

- `inherit`：当前层不决定代理，继续看下一层；在全局设置中表示使用更低优先级的默认代理来源。
- `direct`：当前层决定不使用代理，不再看更低优先级的来源。
- `custom`：当前层决定使用 `URL` 作为代理；目标命中 `NoProxy` 时不使用代理。
- `Choose` 按传入顺序检查各层，返回第一个非 `inherit` 层的决定；全部缺失或为 `inherit` 时 `decided` 为 `false`，调用方再按 `docs/specs/core/netproxy.md` §行为 的环境变量与系统代理规则处理。
- 代理地址必须是绝对 URL，scheme 只支持 `http`、`https`、`socks5`、`socks5h`；必须有主机，不得带路径（`/` 除外）、query 或 fragment。userinfo 允许存在，但只用于代理认证，不得写入日志或错误详情。
- `URL` 在任意 mode 下非空都必须合法；只有 `custom` 使用它。`NoProxy` 是逗号分隔规则，支持 `*`、主机名、后缀（如 `.example.com`）、IPv4 / IPv6、CIDR 与可选端口；空规则忽略。
- 配置不是对象、mode 未知、代理地址或绕过规则非法时返回 `invalid`。

## 测试

- 三层优先级：显式配置 direct / custom 先于全局配置，全部 inherit 时返回 `decided=false`。
- 合法与非法代理地址：各 scheme、缺主机、路径、query、fragment。
- `NoProxy`：精确主机、子域名、前导点、通配符、端口、IPv4、IPv6 与 CIDR。
