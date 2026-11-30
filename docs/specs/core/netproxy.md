# netproxy Spec

模块：`internal/netproxy` · 需求：PB-1、WP-1 ~ WP-5、NF-4

## 职责

代插件发出 HTTP 请求（`ctx.net.fetch`，`docs/specs/packages/plugin-api.md` §ctx 的 `net`），绕开 WebView 的 CORS 限制，并统一超时与错误。

## 接口（绑定）

```go
type Part struct {
    Name        string `json:"name"`
    FileName    string `json:"fileName,omitempty"`
    ContentType string `json:"contentType,omitempty"`
    Text        string `json:"text,omitempty"`
    Base64      string `json:"base64,omitempty"`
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
}

type Response struct {
    Status  int               `json:"status"`
    Headers map[string]string `json:"headers"` // 同名头以 ", " 合并，名称小写
    Body    string            `json:"body"`    // 按 ResponseType 返回文本或 base64
}

func (s *Service) Fetch(req Request) (Response, error)
```

## 行为

- 只允许 `http` 与 `https`；其他协议返回 `invalid`。
- 跟随重定向最多 10 次；不保存 Cookie；使用系统代理设置（`http.ProxyFromEnvironment`）。
- 请求体与响应体各不超过 50 MB，超过返回 `invalid`。
- HTTP 状态码不论是否为 2xx 都正常返回，由插件判断；只有无法完成请求时返回错误：连接失败、DNS、TLS 为 `network`，超时为 `timeout`。
- 日志只记录插件 id、方法、主机名、状态码与耗时，不记录请求头与请求体（其中可能有凭据）。

## 测试

- 用 `httptest` 覆盖：文本与 base64 响应、multipart 上传、重定向、超时、超过大小上限、非 http 协议。
- 日志中不出现 `Authorization` 头的值。
