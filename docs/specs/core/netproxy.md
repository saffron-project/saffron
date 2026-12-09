# netproxy Spec

模块：`internal/netproxy` · 需求：PB-1、WP-1 ~ WP-5、NF-4、NF-7、NET-1、NET-2

## 职责

代插件发出 HTTP 请求（`ctx.net.fetch`，`docs/specs/packages/plugin-api.md` §ctx 的 `net`），绕开 WebView 的 CORS 限制，并统一超时与错误。

## 接口（绑定）

```go
type Part struct {
    Name        string `json:"name"`
    FileName    string `json:"fileName,omitempty"`
    ContentType string `json:"contentType,omitempty"`
    Text        string `json:"text,omitempty"`
    Base64      string `json:"base64,omitempty"` // 与 Text 只填一个
}

type Request struct {
    PluginID     string            `json:"pluginId"` // 由 plugin-host 填写，用于日志
    URL          string            `json:"url"`
    Method       string            `json:"method"`             // 默认 GET
    Headers      map[string]string `json:"headers,omitempty"`
    BodyText     string            `json:"bodyText,omitempty"`
    BodyBase64   string            `json:"bodyBase64,omitempty"`
    Multipart    []Part            `json:"multipart,omitempty"` // 与 Body* 互斥
    TimeoutMs    int               `json:"timeoutMs,omitempty"` // 默认 30000，上限 120000
    ResponseType string            `json:"responseType,omitempty"` // "text"（默认）| "base64"
    Proxy        *proxyconfig.Config `json:"proxy,omitempty"`     // 插件请求级代理覆盖（NET-2）
}

type Response struct {
    Status  int               `json:"status"`
    Headers map[string]string `json:"headers"` // 同名头以 ", " 合并，名称小写
    Body    string            `json:"body"`    // 按 ResponseType 返回文本或 base64
}

func (b *Binding) Fetch(req Request) (Response, error)

type SettingsReader interface {
    Get(scope, key string) (json.RawMessage, bool, error)
}

func NewProxyTransport(settings SettingsReader, base *http.Transport) *http.Transport
```

绑定层只传文本与 base64；插件 API 的 `json` / `bytes` / `Uint8Array` 与这里的字段如何换算，由 `plugin-host` 在调用前转换（`docs/specs/frontend/plugin-host.md` §网络转换）。

## 行为

- 只允许 `http` 与 `https`；其他协议返回 `invalid`。
- 跟随重定向最多 10 次；不保存 Cookie。代理优先级为：`Request.Proxy` > 全局设置 `network.proxy` > 环境变量 > Windows 系统代理；前两层的数据结构与 `direct` / `custom` 语义见 `docs/specs/core/proxyconfig.md`，环境变量使用 Go 的 `http.ProxyFromEnvironment` 规则。Windows 系统代理只在该请求协议对应的环境变量未设置时参与，使用 WinHTTP 当前用户的内置代理配置，支持手动代理、自动检测与 PAC。WPAD / PAC 通过进程生命期内的 WinHTTP session 缓存；自动代理解析是同步的，但缓存命中后不会重复网络发现或 PAC 下载。PAC 下载先不自动提供 Windows 域凭据，只有登录失败时按 WinHTTP 推荐流程重试一次自动登录。可恢复的 WPAD / PAC 错误按 Windows 顺序尝试下一代理机制，读取配置失败或不可恢复错误会使请求失败而不是静默直连。WinHTTP 只识别 PAC 的 `PROXY` 结果；Go transport 在建立连接时选择第一个匹配代理，不实现 PAC 结果列表的逐个故障转移，已复用连接也不会因后续路径或 query 变化重新执行 PAC。Windows 手动 `socks=` 项在实现上映射为 `socks5h`（远端 DNS）作为兼容近似。非 Windows 平台只使用环境变量。`NewProxyTransport` 在每个请求拨号前读取一次全局设置，因此修改设置后新请求立即生效；`app` 把同一个 transport 注入 `market` 与应用 updater，使 Saffron 自身网络请求遵循同一代理链（NET-1）。
- 请求体与响应体各不超过 50 MB，超过返回 `invalid`，错误 `params` 必须携带 `{limitMB: <上限>}`（NF-7）。大二进制经 base64 传输会在 Worker、主线程与 Go 之间复制多份，MVP 接受这一内存开销，不引入分块协议。
- HTTP 状态码不论是否为 2xx 都正常返回，由插件判断；只有无法完成请求时返回错误：连接失败、DNS、TLS 为 `network`，超时为 `timeout`。
- 错误脱敏：包装 `url.Error` 等错误时去掉 URL 的 userinfo 与 query，只保留 scheme、host 与路径，避免凭据进入 `Detail` 与日志。
- 日志只记录插件 id、方法、主机名、状态码与耗时，不记录请求头与请求体（其中可能有凭据）。

## 测试

- 用 `httptest` 覆盖：文本与 base64 响应、multipart 上传、重定向、超时、超过大小上限、非 http 协议。
- 用本地 HTTP 代理覆盖：请求级代理优先于全局代理；全局 `direct` 不使用环境变量代理；未设置时落到环境变量（NET-1、NET-2）。Windows 手动代理的协议选择、`socks=` 到 `socks5h` 的兼容映射、通配符与 `<local>` 绕过规则用纯函数测试覆盖，Windows 文件至少跨平台编译。
- 带 userinfo 与 query 的 URL 出错时，`Detail` 与日志不含这些部分。
- 日志中不出现 `Authorization` 头的值。
