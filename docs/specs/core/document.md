# document Spec

模块：`internal/document` · 需求：ED-3、ED-4、SV-1、SV-2、WS-5、PH-1 · 架构：`docs/architecture.md` §文章文件、`docs/assets/architecture/modules.html` 图 4 ~ 图 6

## 职责

文章文件唯一的写入者：读取并拆分 front matter 与正文，按修改操作合成并原子写入，识别 Saffron 以外的修改并拒绝覆盖。

## 接口（绑定）

```go
type Doc struct {
    Path      string         `json:"path"`
    Meta      map[string]any `json:"meta"`      // front matter 转成的 JSON 对象；无 front matter 时为 {}
    MetaError string         `json:"metaError,omitempty"` // front matter 无法解析时的原因
    Body      string         `json:"body"`      // 正文，换行统一为 \n
    Hash      string         `json:"hash"`      // 整个文件字节的 SHA-256（十六进制）
}

type MetaOp struct {
    Op    string `json:"op"`              // "set" | "delete"
    Key   string `json:"key"`             // 只支持顶层字段
    Value any    `json:"value,omitempty"`
}

type SaveRequest struct {
    Path    string   `json:"path"`
    Body    *string  `json:"body,omitempty"` // nil 表示正文不变
    Meta    []MetaOp `json:"meta,omitempty"`
    Resolve string   `json:"resolve,omitempty"` // "" | "mine"：冲突时以当前内容覆盖磁盘
}

type SaveResult struct {
    Hash string `json:"hash"`
}

func (s *Service) Open(path string) (Doc, error)  // 打开并跟踪该路径
func (s *Service) Close(path string) error        // 停止跟踪
func (s *Service) Read(path string) (Doc, error)  // 只读解析，不跟踪（供发布等读取任意文章）
func (s *Service) Save(req SaveRequest) (SaveResult, error)
```

非绑定（供其他 Go 模块调用）：

```go
func (s *Service) UpdateFrontMatter(path string, edit func(root *yaml.Node) error) error // history 使用
func (s *Service) OnDiskChange(path string)                                              // workspace 使用
func (s *Service) Moved(from, to string)
func (s *Service) Removed(path string)
```

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `document:external-change` | `{path}` | 被跟踪的文章在 Saffron 外被修改 |
| `document:meta-changed` | `{path, meta, hash}` | `UpdateFrontMatter` 写入了被跟踪的文章 |
| `document:moved` | `{from, to}` | 被跟踪的文章被改名 |
| `document:removed` | `{path}` | 被跟踪的文章被删除（含移入回收站与外部删除） |

## 行为

### 解析

- 文件以 `---` 行开头，到下一个 `---` 或 `...` 行为止是 front matter；其余为正文。不以 `---` 开头的文件没有 front matter。
- front matter 用 `go.yaml.in/yaml/v3` 解析为节点树并保留原始字节；根节点不是映射或解析失败时，`Meta` 为 `{}`、`MetaError` 给出原因，此时 `Save` 中的 `Meta` 操作返回 `invalid`，正文仍可保存，front matter 原样保留。
- 编码：UTF-8；保留文件开头的 BOM。换行：文件中首个换行为 `\r\n` 的视为 CRLF 文件，读取时正文统一为 `\n`，写回时还原为 CRLF。
- 文件超过 20 MB 返回 `invalid`。

### 跟踪状态

每个被跟踪的路径保存：最后一次读到或写入的哈希 `known`、解析结果、`conflict` 标记。同一路径的所有操作串行执行（每路径一把锁）。

### 保存

1. 读取磁盘当前内容，计算哈希；与 `known` 不同说明文件在 Saffron 外被改过：设置 `conflict`、发出 `document:external-change`、返回 `conflict`。
2. `conflict` 已设置时，只有 `Resolve: "mine"` 的请求可以写入，其余返回 `conflict`。
3. 合成：
   - 没有 `Meta` 操作时，front matter 原样使用原始字节。
   - 有 `Meta` 操作时，在节点树上修改：`set` 已有字段时原位替换值，新字段追加到末尾；`delete` 删除字段；再以 2 空格缩进编码。其余字段的顺序、注释与不认识的字段保留（ED-4）。front matter 被删空且原文件没有 front matter 时不写入 `---` 块。
   - `Body` 为 `nil` 时使用当前正文。
4. 原子写入：在同一文件夹写 `.<文件名>.saffron-tmp`，`fsync`，`rename` 覆盖原文件，再对所在文件夹 `fsync`（Windows 跳过最后一步）；保留原文件权限。任何一步失败都删除临时文件并返回 `io`，原文件不变（SV-1）。
5. 更新 `known`、清除 `conflict`，返回新哈希。

`Save` 不判断内容是否「有改动」；未修改的文章不发起保存由 `editor-host` 保证（ED-3）。

### 外部修改

- `OnDiskChange(path)`：路径未被跟踪则忽略；读取文件计算哈希，等于 `known` 则忽略（自己的写入）；否则设置 `conflict` 并发出 `document:external-change`。
- 前端在没有未保存改动时调用 `Open` 重新加载，`Open` 会刷新 `known` 并清除 `conflict`；有未保存改动时由用户选择，选择「保留当前版本」以 `Resolve: "mine"` 保存（`docs/specs/frontend/editor-host.md` §冲突）。

### front matter 更新（供 history）

- `UpdateFrontMatter` 读取磁盘当前内容（不检查 `known`，以磁盘为准），在节点树上执行 `edit`，按 §保存 第 3、4 步写入，更新 `known`。
- 路径被跟踪时发出 `document:meta-changed`；前端之后的保存在新的 front matter 上合成，不会被判为冲突，因为 `known` 已更新。

### 路径变化

- `Moved(from, to)`：把跟踪状态移到新路径并发出 `document:moved`。
- `Removed(path)` 或监听发现文件被删除：停止跟踪并发出 `document:removed`。

## 测试

- 无 front matter、空 front matter、非法 YAML、CRLF、BOM 的读取与写回。
- 只改正文时 front matter 字节不变；`set` / `delete` 保留其他字段的顺序与注释、不认识的字段（ED-4）。
- 同一篇文章只改一处，其余字节不变（ED-3，配合 `testdata/markdown/` 语料）。
- 写入中途失败（模拟 `rename` 出错）后原文件完整、无残留临时文件（SV-1）。
- 外部修改后 `Save` 返回 `conflict`；`Resolve: "mine"` 后写入成功；`Open` 后清除冲突（WS-5）。
- `UpdateFrontMatter` 与 `Save` 交替执行时不误报冲突，且两者的修改都保留（PH-1）。
- 改名与删除发出 `moved` / `removed`。
