# workspace Spec

模块：`internal/workspace` · 需求：WS-1 ~ WS-5、ED-6、IMG-1 · 界面：`docs/design.md` §A4、§B2、§D2

## 职责

管理当前打开的文章库：目录树、文件与文件夹操作、文件变化监听、快速打开用的标题索引、文章库内文件的读取与资源写入，以及供 WebView 显示本地图片的资源路由。文章内容的读取与保存由 `document` 负责（`docs/specs/core/document.md`）。

## 接口（绑定）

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

func (s *Service) Open(absPath string) (LibraryInfo, error)
func (s *Service) Current() (*LibraryInfo, error)                    // 未打开返回 nil
func (s *Service) Tree() (*Node, error)                               // 根节点 Path 为 ""
func (s *Service) Index() ([]IndexEntry, error)
func (s *Service) CreateArticle(dir string) (string, error)           // 返回新文章路径
func (s *Service) CreateDir(parent, name string) (string, error)
func (s *Service) Rename(path, newName string, uniquify bool) (string, error) // 返回新路径
func (s *Service) Trash(path string) error
func (s *Service) Reveal(path string) error
func (s *Service) ReadFile(path string) ([]byte, error)               // 供插件读取，≤ 50 MB
func (s *Service) WriteAsset(articlePath, fileName string, data []byte) (string, error) // 返回相对文章的引用路径
```

非绑定：`Handler() http.Handler`，由 `app` 挂在 `/library/`（§资源路由）。

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `workspace:tree-changed` | `{}` | 目录树有增删改名，合并 200 ms 内的变化后发出一次 |
| `workspace:index-changed` | `{}` | 标题索引有变化（含仅 front matter 的 `title` 变化） |

## 行为

### 打开

- `Open` 要求目录存在且可读，否则返回 `not_found` / `io`；打开新文章库会停止旧的监听并清空索引。
- 打开时递归删除残留的 `.<文件名>.saffron-tmp` 文件（`docs/architecture.md` §文章文件）。
- 是否记住文章库由前端写入 `appstate.library`（`docs/specs/core/appstate.md`）。

### 目录树

- 只包含文件夹与扩展名为 `.md`（不区分大小写）的文件；跳过以 `.` 开头的文件与文件夹、`node_modules`，以及临时文件。
- 排序：文件夹在前，文章在后；同类按名称的自然顺序（数字按数值比较，不区分大小写）。
- 符号链接：跟随指向文章库内部的链接，跳过指向外部的链接。

### 路径

- 所有参数中的路径为相对路径；含 `..`、绝对路径或解析后越出文章库根目录的，返回 `outside_library`。未打开文章库时同样返回 `outside_library`。
- 名称校验（新建文件夹、重命名）：去掉首尾空白；不得为空、`.`、`..`，不得含 `/ \ : * ? " < > |` 与控制字符，否则返回 `invalid`。

### 新建与重命名

- `CreateArticle(dir)` 在 `dir` 中创建空文件 `未命名.md`，重名时依次尝试 `未命名 2.md`、`未命名 3.md`……；由标题生成文件名在首次输入标题后由 `editor-host` 调用 `Rename(path, 标题, true)` 完成（ED-4，`docs/specs/frontend/editor-host.md` §新建文章）。
- `Rename` 只改名，不移动到其他文件夹；文章的 `newName` 不含 `.md` 时自动补上。`uniquify` 为 `false` 时重名返回 `already_exists`，为 `true` 时按上一条规则加序号。用标题作文件名时先把非法字符替换为空格、合并连续空白，并截断到 100 个字符。
- 改名或移入回收站的路径若在 `document` 中处于打开状态，调用 `document.Moved` / `document.Removed`（`docs/specs/core/document.md` §路径变化）。

### 回收站与显示

- `Trash` 与 `Reveal` 调用 `platform`（`docs/specs/core/platform.md`）；不弹确认（`docs/design.md` §B2）。

### 监听

- 用 fsnotify 递归监听文章库，新建文件夹时追加监听；同一路径 100 ms 内的多个事件合并为一次。
- `.md` 文件的写入、创建、删除、改名：通知 `document.OnDiskChange(path)`，并增量更新索引。
- 监听本身出错（如超出系统监听上限）：记录日志并改为每 5 秒对比一次目录树的修改时间，不中断其他功能。

### 标题索引

- 第一次调用 `Index` 时构建：读取每篇文章开头不超过 64 KB 的内容，解析 front matter 的 `title`；之后随监听增量更新。
- 解析 front matter 失败时以文件名为标题。

### 资源写入（IMG-1）

- `WriteAsset` 把数据写入 `<文章所在文件夹>/assets/<fileName>`，文件夹不存在时创建；文件名按 §路径 校验，重名时在扩展名前加 `-2`、`-3`……
- 返回值为相对文章的引用路径，如 `assets/image-20261127-140200.png`。

### 资源路由

- `/library/<相对路径>` 返回文章库中的文件，供写作区显示相对路径图片（ED-6）；越界或不存在返回 404；只允许常见图片扩展名（png、jpg、jpeg、gif、webp、svg、avif）。
- 文章中的相对路径以文章所在文件夹为基准，由编辑器插件换算为 `/library/` 地址（`docs/specs/plugins/editor-default.md` §图片）。

## 测试

- 目录树的过滤与排序；越界路径返回 `outside_library`。
- 新建、重命名（含 `uniquify`）、移入回收站后磁盘与 `tree-changed` 事件正确（WS-3）。
- 外部新建 / 修改 / 删除文件触发 `document.OnDiskChange` 与索引更新（WS-5、WS-4）。
- 打开文章库时删除残留的临时文件。
- `WriteAsset` 创建 `assets/`、处理重名（IMG-1）。
- 资源路由拒绝越界路径与非图片文件。
