# document Spec

模块：`internal/document` · 需求：ED-3、ED-4、SV-1、SV-2、WS-5、PH-1、NF-7 · 架构：`docs/architecture.md` §文章文件

## 职责

文章文件唯一的写入者：读取并拆分 front matter 与正文，按修改操作合成并原子写入；以「比较后写入」识别 Saffron 以外的修改，不覆盖未见过的磁盘内容。

## 接口

绑定适配器 `document.Binding` 只暴露下面四个方法（Wails 会绑定服务上的全部导出方法，内部方法因此放在未注册的 `document.Service` 上，见 `docs/specs/core/app.md` §绑定）。

```go
type Doc struct {
    Path      string         `json:"path"`
    Meta      map[string]any `json:"meta"`                // front matter 转成的 JSON 对象；没有或为空时为 {}
    MetaError string         `json:"metaError,omitempty"` // front matter 无法解析或根不是映射时的原因
    Body      string         `json:"body"`                // 正文，换行统一为 \n
    Hash       string         `json:"hash"`       // 整个文件字节的 SHA-256（十六进制）
    RootEpoch  int            `json:"rootEpoch"`  // 当前文章库代际，切换文章库时递增
    WriteToken string         `json:"writeToken"` // 当前文件身份的不透明令牌；改名随文件迁移，路径复用时改变
}

type MetaOp struct {
    Op    string `json:"op"`              // "set" | "delete"
    Key   string `json:"key"`             // 只支持顶层字段
    Value any    `json:"value,omitempty"`
}

type SaveRequest struct {
    Path     string   `json:"path"`
    BaseHash string   `json:"baseHash"`          // 编辑器内容所基于的磁盘版本
    Body     *string  `json:"body,omitempty"`    // nil 表示正文不变
    Meta     []MetaOp `json:"meta,omitempty"`      // 正常保存时应用到磁盘 front matter 的增量操作
    FullMeta map[string]any `json:"fullMeta,omitempty"` // 编辑器版本的完整元数据；只在 Resolve 为 "mine" 时作为完整替换
    RootEpoch int    `json:"rootEpoch"`           // 必须等于当前 root 代际，否则返回 conflict
    WriteToken string `json:"writeToken"`          // 必须等于该路径当前文件身份的令牌，否则返回 conflict
    Resolve  string   `json:"resolve,omitempty"` // "" | "mine"：用户在冲突中选择保留当前版本，跳过比较
}

// 绑定
func (b *Binding) Open(path string) (Doc, error)  // 读取并开始监视该路径的外部修改
func (b *Binding) Close(path string) error        // 停止监视
func (b *Binding) Read(path string) (Doc, error)  // 只读解析，不监视
func (b *Binding) Save(req SaveRequest) (SaveResult, error)

type SaveResult struct {
    Hash string         `json:"hash"`
    Meta map[string]any `json:"meta"` // 实际写入后的完整 front matter
}

// 内部，供其他 Go 模块调用
func (s *Service) SetRoot(root string)                                            // workspace 打开文章库时设置
func (s *Service) ExtractTitle(head []byte) string                                // workspace 标题索引用；head 为文章开头不超过 64 KB
func (s *Service) BeginLibraryMutation() func()                                   // workspace 结构变更与资源写入使用；返回解锁函数
func (s *Service) UpdateFrontMatter(path string, edit func(m *yaml.Node) error) error // history 使用；m 一定是映射节点
func (s *Service) OnIdentityChange(path string) // workspace: Remove/Rename provenance, including immediate recreation
func (s *Service) OnDiskChange(path string)                                       // workspace：文件被写入或创建
func (s *Service) Removed(path string)                                            // workspace：文件或文件夹被删除，可为前缀
func (s *Service) Moved(from, to string)                                          // workspace：文件或文件夹被改名，可为前缀
```

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `document:external-change` | `{path, hash}` | 被监视的文章在 Saffron 外被修改；`hash` 为新的磁盘版本 |
| `document:meta-changed` | `{path, meta, fromHash, hash}` | `UpdateFrontMatter` 写入了任意文章 |
| `document:moved` | `{from, to}` | 被监视的文章（或其所在文件夹）被改名 |
| `document:removed` | `{path}` | 被监视的文章（或其所在文件夹）被删除，含移入回收站与外部删除 |

## 行为

### 路径

所有方法的 `path` 先经 `libpath.Resolve(root, path)`（`docs/specs/core/workspace.md` §路径）；未设置 root 或路径不合法返回 `outside_library` / `invalid`。

### 解析

1. 文件开头若有 UTF-8 BOM，先记下并去掉，再识别 front matter；写回时恢复 BOM。
2. 第一行恰为 `---`（允许行尾空白）时，向后找第一行恰为 `---` 或 `...` 的结束行：找到则二者之间是 front matter，其余为正文；找不到则整个文件视为正文、没有 front matter。
3. front matter 用 `go.yaml.in/yaml/v3` 解析为节点树并保留原始字节：
   - 内容为空或只有注释 / `null`：视为空映射。
   - 根是映射：正常。
   - 解析失败或根不是映射：`Meta` 为 `{}`，`MetaError` 给出原因；此时 `Meta` 操作与 `UpdateFrontMatter` 返回 `invalid` 且文件不变，正文仍可保存，front matter 原样保留。
4. 换行：文件中第一个换行为 `\r\n` 时视为 CRLF 文件。读取时正文统一为 `\n`；写回时正文与重新编码的 front matter 都还原为 CRLF，原样保留的 front matter 字节不变。
5. 文件超过 20 MB 返回 `invalid`，错误 `params` 必须携带 `{limitMB: <上限>}`（NF-7）。

### 保存

同一路径的保存与 front matter 更新串行执行（每路径一把锁）。`document` 另持有文章库级变更锁：`Save` 与 `UpdateFrontMatter` 先进入文章库级变更锁，再进入路径锁；`workspace` 创建、重命名、移入回收站与写入资源前通过 `BeginLibraryMutation` 进入同一把文章库级锁，但不得反过来在持有路径锁时等待它。锁内只执行一次文件系统变更或一次文章写入，因此结构变化会等待在途写入完成，新的写入也不会在结构变化进行到一半时开始。`Moved` / `Removed` 只更新内存中的监视与文件身份映射，不获取路径写锁，避免与上面的锁顺序形成死锁。`SetRoot` 递增全局 `RootEpoch` 并清空监视、写令牌与哈希血缘，旧文章库的在途请求完成后若代际不符一律失败，绝不写入新库。

每个打开或读取过的路径都有一个不透明 `WriteToken`。删除或改名会使旧路径的令牌失效；`Moved` 把令牌迁移到新路径；同一旧路径之后重新出现文件时视为新文件身份并生成新令牌。保存必须携带打开时取得的 `WriteToken`，因此旧编辑器实例不能把内容写入复用路径的新文件。外部修改内容但不改变文件身份时令牌不变。

1. 读取磁盘当前内容并计算哈希 `disk`，先校验 `RootEpoch` 与 `WriteToken`。`Resolve` 为空且 `disk != BaseHash` 时，若 `disk` 是 `BaseHash` 经 `document` 自身 front matter 写入形成的后继、且两边正文相同，则允许在该后继上重放本次正文与元数据操作；否则返回 `conflict`，不写入。文件已不存在或令牌不符时同样返回 `conflict`。
2. 合成：
   - `Resolve` 为空时，正常保存只应用 `Meta` 增量操作；`FullMeta` 只是编辑器在冲突时使用的完整快照，不参与正常合成。没有 `Meta` 操作时，front matter 使用原始字节。
   - `Resolve: "mine"` 必须同时提供 `FullMeta`；此时用编辑器版本的正文与 `FullMeta` 完整替换 front matter 映射，不混入外部版本的元数据。`Resolve` 为空但提供了 `FullMeta` 不是错误。
   - 有 `Meta` 操作时在映射节点上修改：`set` 已有字段时原位替换值，新字段追加到末尾；`delete` 删除字段；再以 2 空格缩进编码。其余字段的顺序、注释与不认识的字段保留（ED-4）。原文件没有 front matter 且修改后映射为空时，不写入 `---` 块。
   - `Body` 为 `nil` 时使用磁盘上的当前正文。
3. 原子写入，分两段处理失败：
   - **rename 之前**：在同一文件夹写 `.<文件名>.saffron-tmp`，按原文件的权限位 `chmod`（Windows 只保留只读属性），`fsync`，`rename` 覆盖原文件。任何一步失败都删除临时文件并返回 `io`，原文件不变（SV-1）。
   - **rename 之后**：对所在文件夹 `fsync`（Windows 跳过）。这一步失败时新内容已生效，记录警告日志并按成功返回。
   - 不保留扩展属性、ACL、资源叉与硬链接关系；文章是符号链接的情况不会出现（`docs/specs/core/workspace.md` §路径）。
4. 记录新哈希为该路径的「自己最后写入」，并记录 `(父哈希 → 新哈希, 是否只改 front matter)` 的短期写血缘，用于识别第 1 步中 Saffron 自己的元数据写入；外部写入不在血缘中。返回的 `Meta` 是本次实际写入后的完整 front matter，供编辑器推进自己的基准元数据。

残留竞争窗口：第 1 步比较之后、第 3 步 rename 之前，若有其他程序写入同一文件，它的写入会被覆盖且无法察觉。窗口只有一次本地写入的时长，MVP 接受这一限制，不做额外加固。

`Save` 不判断内容是否「有改动」；未修改的文章不发起保存由 `editor-host` 保证（ED-3）。

### 外部修改

- `Open` 把路径加入监视集合并记录读到的哈希；`Close` 移出。
- `OnDiskChange(path)`：路径不在监视集合中则忽略；读取并计算哈希，等于该路径「自己最后写入」或 `Open` 时读到的哈希则忽略；否则发出 `document:external-change`。
- 冲突的判定只依赖 `BaseHash`：前端在收到事件后可以重新 `Open`（使用磁盘版本），或以 `Resolve: "mine"` 保存（保留当前版本），见 `docs/specs/frontend/editor-host.md` §冲突。document 不保存「冲突中」状态，因此关闭后再保存也能安全比较。

### 标题提取（供 workspace）

`ExtractTitle(head)` 只读取文章开头不超过 64 KB 的字节，按 §解析 相同的 BOM、CRLF、front matter 结束符与 YAML 规则解析；结束符缺失、YAML 非法、根不是映射、`title` 不是字符串或为空字符串时返回空字符串。它不读取完整文件、不修改监视状态，供 workspace 构建标题索引；调用方在返回空字符串时回退为文件名。

### front matter 更新（供 history）

1. 在该路径的锁内读取磁盘内容，记下哈希 `fromHash`。
2. 解析失败或根不是映射：返回 `invalid`，文件不变。
3. 没有 front matter 时以空映射开始；调用 `edit(m)`，`m` 始终为映射节点；`edit` 返回错误则不写入。
4. 按 §保存 第 2 ~ 4 步写入（正文为磁盘上的当前正文），发出 `document:meta-changed {path, meta, fromHash, hash}`。

编辑器只在自己的 `BaseHash` 等于 `fromHash` 时把 `BaseHash` 更新为 `hash`；否则说明在此之前磁盘已被外部修改，编辑器保留旧 `BaseHash`，下一次保存按冲突处理，外部修改不会被掩盖。

### 路径变化

- `Moved(from, to)`：`from` 为文件或文件夹；监视集合、写令牌中等于 `from` 或以 `from/` 开头的路径全部换成新前缀，逐个发出 `document:moved`。旧前缀的令牌同时失效。
- `Removed(path)`：同样按前缀匹配，移出监视集合与写令牌并逐个发出 `document:removed`。
- workspace 自己发起的结构变更仍可能产生 fsnotify 事件。workspace 必须在文件系统操作成功后的同一锁内先调用 `Moved` / `Removed` 再解锁；document 对随后到达的 watcher 旧路径事件按已失效身份去重，不得再把刚迁移的文章当作外部删除。

## 测试

- 解析：无 front matter、空 front matter、只有注释、`null`、非法 YAML、根为列表、只有起始 `---` 没有结束行、`...` 结束、BOM、CRLF 的读取与写回（含 CRLF 文件新增字段后无混合换行）。
- 只改正文时 front matter 字节不变；`set` / `delete` 保留其他字段的顺序、注释与不认识的字段（ED-4）。
- 同一篇文章只改一处，其余字节不变（ED-3，配合 `testdata/markdown/` 语料）。
- rename 之前失败（模拟）后原文件完整、无临时文件；文件夹 `fsync` 失败时按成功返回（SV-1）。
- `BaseHash` 或 `WriteToken` 不符返回 `conflict`；`Resolve: "mine"` 写入成功；`Close` 后用正确的 `BaseHash` 与 `WriteToken` 仍可保存（WS-5、SV-2）。
- 外部修改后紧接着 `UpdateFrontMatter`：事件中的 `fromHash` 与编辑器的 `BaseHash` 不同，编辑器的下一次保存返回 `conflict`（PH-1、WS-5）。
- 文件夹改名与删除按前缀更新监视集合与写令牌并发出事件；workspace 自身改名后的 watcher 旧路径事件不会把文章误报为删除。
- 超过 20 MB 的文件返回 `invalid`（NF-7）。
