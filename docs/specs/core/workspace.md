# workspace Spec

模块：`internal/workspace`、`internal/libpath` · 需求：WS-1 ~ WS-5、ED-6、IMG-1、NF-7 · 界面：`docs/design.md` §A4、§B2、§D2

## 职责

管理当前打开的文章库：目录树、文件与文件夹操作、文件变化监听、快速打开用的标题索引、文章库内文件的读取与资源写入，以及供 WebView 显示本地图片的资源路由。文章内容的读取与保存由 `document` 负责（`docs/specs/core/document.md`）。路径校验由无状态的 `libpath` 包提供，`workspace` 与 `document` 共用。

## 接口

绑定适配器 `workspace.Binding` 暴露下列方法；`Handler` 等内部方法在 `workspace.Service` 上（`docs/specs/core/app.md` §绑定）。

```go
type LibraryInfo struct {
    Path string `json:"path"` // 绝对路径
    Name string `json:"name"` // 文件夹名，显示在 B2 标题行
}

type Node struct {
    Path     string  `json:"path"`     // 相对路径
    Name     string  `json:"name"`     // 文章不含 .md
    Kind     string  `json:"kind"`     // "dir" | "article"
    Children []*Node `json:"children,omitempty"`
}

type IndexEntry struct {
    Path  string `json:"path"`
    Title string `json:"title"` // front matter 的 title，缺失时为文件名（不含 .md）
}

// 绑定
func (b *Binding) Open(absPath string) (LibraryInfo, error)
func (b *Binding) Current() (*LibraryInfo, error)                      // 未打开返回 null
func (b *Binding) Tree() (*Node, error)                                 // 根节点 Path 为 ""
func (b *Binding) Index() ([]IndexEntry, error)
func (b *Binding) CreateArticle(dir string) (string, error)            // 返回新文章路径
func (b *Binding) CreateDir(parent, name string) (string, error)
func (b *Binding) Rename(path, newName string, uniquify bool) (string, error) // 返回新路径
func (b *Binding) Trash(path string) error
func (b *Binding) Reveal(path string) error
func (b *Binding) ReadFile(path string) ([]byte, error)
func (b *Binding) WriteAsset(articlePath, fileName string, data []byte) (string, error) // 返回相对文章的引用路径

// 内部
func (s *Service) Handler() http.Handler // 由 app 挂在 /library/

// libpath
func Resolve(root, rel string) (abs string, err error)
func ValidName(name string) error
```

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `workspace:tree-changed` | `{}` | 目录树有增删改名，合并 200 ms 内的变化后发出一次 |
| `workspace:index-changed` | `{}` | 标题索引有变化（含仅 front matter 的 `title` 变化） |

## 行为

### 打开

- `Open` 要求目录存在且可读，否则返回 `not_found` / `io`；打开新文章库会停止旧的监听、清空索引，并调用 `document.SetRoot`。
- 打开时递归删除残留的 `.<文件名>.saffron-tmp` 文件（`docs/architecture.md` §文章文件）。
- 是否记住文章库由前端写入 `appstate`（`docs/specs/core/appstate.md`）。

### 路径（`libpath`）

- 参数中的路径为文章库内的相对路径，以 `/` 分隔。`Resolve` 拒绝：空路径以外的绝对路径、含 `\`、含 `.` 或 `..` 段、URL 编码的分隔符；拼接后越出根目录的返回 `outside_library`，其余返回 `invalid`。
- 路径中任何一段是符号链接时返回 `invalid`（逐段 `Lstat`），保证读写与监听的都是文章库内的真实文件（WS-2）。
- `ValidName`：去掉首尾空白后不得为空、`.`、`..`，不得含 `/ \ : * ? " < > |` 与控制字符，否则返回 `invalid`。由标题生成文件名时的清洗在调用方完成（`docs/specs/frontend/editor-host.md` §新建文章）。
- 未打开文章库时，所有需要路径的方法返回 `outside_library`。

### 目录树（WS-2）

- 包含全部文件夹与扩展名为 `.md`（不区分大小写）的文件；以 `.` 开头的文件夹照常包含。只跳过 `.git` 文件夹与临时文件。
- 符号链接（指向文件或文件夹）不跟随、不出现在树中，也不被监听。
- 排序：文件夹在前，文章在后；同类按名称的自然顺序（数字按数值比较，不区分大小写）。

### 新建与重命名

创建、重命名、移入回收站与资源写入都可能与文章写入竞争，因此按以下顺序执行：

1. 校验路径与名称；
2. 调用 `document.BeginLibraryMutation()` 进入文章库级变更锁，等待在途文章写入完成；
3. 在锁内执行文件系统操作；
4. 成功且影响文章路径时，仍在同一锁内调用 `document.Moved` / `document.Removed` 更新文件身份，然后解锁；失败时只解锁，不通知 document；
5. 解锁后再发出 `workspace` 事件。

- `CreateArticle(dir)` 在 `dir` 中创建空文件 `未命名.md`，重名时依次尝试 `未命名 2.md`、`未命名 3.md`……
- `CreateDir(parent, name)`：`name` 非空时按 `ValidName` 校验，重名返回 `already_exists`，不自动编号；`name` 为空或全是空白时在 `parent` 中创建 `未命名`，重名时依次尝试 `未命名 2`、`未命名 3`……创建成功后发出目录树变化事件。
- `Rename` 只改名，不移动到其他文件夹；`newName` 按 `ValidName` 校验，文章的 `newName` 不含 `.md` 时自动补上。`uniquify` 为 `false` 时重名返回 `already_exists`，为 `true` 时按上一条规则加序号。
- 改名后在同一变更锁内调用 `document.Moved(旧路径, 新路径)`；对文件夹同样调用，由 document 按前缀处理。

### 回收站与显示

- `Trash` 与 `Reveal` 调用 `platform`（`docs/specs/core/platform.md`）；`Trash` 按上面的变更锁顺序执行，成功后在同一锁内调用 `document.Removed(path)`。`Reveal` 只读，不需要变更锁。`Trash` 的空路径与库根路径返回 `invalid`，不得调用 `platform`。不弹确认（`docs/design.md` §B2）。

### 监听

- 用 fsnotify 递归监听文章库（跳过 `.git` 与符号链接）。新建文件夹时追加监听，并立即补扫该文件夹，避免在追加监听前写入的文件被漏掉。
- 同一路径 100 ms 内的多个事件合并为一次，按类型分发：
  - `.md` 文件的写入、创建：`document.OnDiskChange(path)`，并增量更新索引。
  - 文件或文件夹的删除、改名（fsnotify 只报告旧路径）：`document.Removed(旧路径)`；改名后的新路径按创建处理。
  - 任何结构变化：发出 `workspace:tree-changed`。
- 监听本身出错（如超出系统监听上限）：记录日志并改为每 5 秒对比一次目录树的修改时间，不中断其他功能。

### 标题索引

- 第一次调用 `Index` 时构建：读取每篇文章开头不超过 64 KB 的内容，并调用 `document.ExtractTitle`；该接口与完整文章解析共用同一 BOM、CRLF、结束符与非法 YAML 规则，`workspace` 不实现自己的 front matter 解析。之后随监听增量更新。
- 解析 front matter 失败时以文件名为标题。

### 读取与资源写入

- `ReadFile` 用于插件读取文章库内的文件，超过 50 MB 返回 `invalid`，错误 `params` 必须携带 `{limitMB: <上限>}`（NF-7）。
- `WriteAsset` 把数据写入 `<文章所在文件夹>/assets/<fileName>`（IMG-1），文件夹不存在时创建；文件名按 `ValidName` 校验；用 no-clobber 原子创建，重名时在扩展名前加 `-2`、`-3`……并重新尝试，快速连续插入不会产生竞态覆盖。数据超过 20 MB 返回 `invalid`（NF-7）。它也按上面的变更锁顺序执行，避免父文件夹同时被改名或移入回收站后又在旧位置重建。
- 返回值为最终实际写入文件、相对文章的未编码引用路径，如 `assets/image-20261127-140200.png`；重名加序号后的名字也包含在返回值中。调用方必须把该返回值作为唯一权威，不得自行用原文件名重拼。

### 资源路由

- `/library/<相对路径>` 返回文章库中的文件，供写作区显示相对路径图片（ED-6）：URL 路径解码一次后经 `libpath.Resolve` 校验，不合法或不存在返回 404；只允许图片扩展名（png、jpg、jpeg、gif、webp、svg、avif）。
- 文章中的相对路径如何换算为 `/library/` 地址见 `docs/specs/frontend/editor-host.md` §图片解析。

## 测试

- `libpath`：绝对路径、`..`、`\`、`%2e%2e`、符号链接段均被拒绝。
- 目录树：`.drafts/` 中的文章可见，`.git` 与符号链接不出现；排序规则（WS-2）。
- 新建、重命名（含 `uniquify`）、移入回收站后磁盘与 `tree-changed` 事件正确（WS-3）；结构变更与在途保存交错时不会在旧路径复活文件。
- 外部新建 / 修改 / 删除文件、改名文件夹时分别调用 `OnDiskChange` / `Removed`，索引同步更新（WS-4、WS-5）。
- 新建文件夹后立即写入的文件不会漏掉。
- 打开文章库时删除残留的临时文件。
- `WriteAsset` 创建 `assets/`、处理重名（IMG-1）；`ReadFile` 与 `WriteAsset` 的大小上限（NF-7）。
- 资源路由拒绝越界路径与非图片文件。
