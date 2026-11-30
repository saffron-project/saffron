# commands Spec

模块：`frontend/src/commands/` · 需求：CMD-1 ~ CMD-3、WS-4、NF-1 · 界面：`docs/design.md` §全局交互（快捷键）、§D1、§D2

## 职责

命令注册表、快捷键分发、命令面板（D1）与快速打开（D2）。核心与插件的所有动作都以命令注册，菜单、按钮、快捷键与命令面板都通过执行命令触发。

## 接口

```ts
interface Command {
  id: string;
  title: string;
  source: string;            // "核心" 或插件名称（D1 第二列）
  pluginId?: string;
  keybinding?: string;
  run(...args: unknown[]): unknown | Promise<unknown>;
  enabled?(): boolean;       // 不可用时不出现在命令面板中，快捷键不触发
}

export function register(cmd: Command): () => void;
export function execute(id: string, ...args: unknown[]): Promise<unknown>;
export function list(): Command[];
export function openPalette(mode: 'commands' | 'files'): void;
export function setArticleOpener(fn: (path: string) => void): void;
```

## 核心命令（CMD-3）

| id | 名称 | 快捷键 |
| --- | --- | --- |
| `core.openLibrary` | 打开文章库 | `Mod+O` |
| `core.quickOpen` | 快速打开 | `Mod+P` |
| `core.commandPalette` | 命令面板 | `Mod+Shift+P` |
| `core.newArticle` | 新建文章 | `Mod+N` |
| `core.newFolder` | 新建文件夹 | — |
| `core.rename` | 重命名 | — |
| `core.delete` | 删除 | — |
| `core.toggleArticleList` | 开关文章列表 | `Mod+Shift+E` |
| `core.toggleHistory` | 开关发布历史面板 | — |
| `core.togglePanel.<插件 id>.<面板 id>` | 开关<面板名称>（每个插件面板一条，随插件启停增删） | — |
| `core.toggleFocus` | 进入 / 退出专注模式 | `Mod+Shift+F` |
| `core.openSettings` | 打开设置 | `Mod+,` |
| `core.openPluginManager` | 打开插件管理 | — |
| `core.switchTheme` | 切换主题（打开主题选择列表） | — |

「插入图片」「发布当前卡片」「一键发布全部」由对应的内置插件注册（`docs/specs/plugins/image.md`、`docs/specs/plugins/quick-publish.md`）。

- `core.rename`、`core.delete` 作用于文章列表中的选中项；文章列表没有焦点时作用于当前文章。
- `core.newArticle` / `core.newFolder` 在文章列表的选中文件夹中创建；没有选中时在当前文章所在文件夹，再没有则在根目录。

## 快捷键

- 语法：`Mod+Shift+P`，修饰键 `Mod`、`Ctrl`、`Alt`、`Shift` 以 `+` 连接，最后为按键名（`KeyboardEvent.key`，字母不区分大小写，另有 `Enter`、`Esc`、`,` 等）。
- `Mod` 在 macOS 为 Cmd，其他平台为 Ctrl（NF-1）；命令面板按平台显示（macOS 用 `⌘⇧P`，其他平台用 `Ctrl+Shift+P`）。
- 分发：在 `window` 上以捕获阶段监听 `keydown`；命中已注册的快捷键时阻止默认行为并执行命令。写作区内，编辑器插件的快捷键优先于插件命令，但核心命令（上表）总是优先。
- 冲突：先注册者生效，后注册者的快捷键忽略并记日志；插件快捷键不能覆盖核心快捷键。

## 命令面板与快速打开

- 同一个弹出框：`Mod+Shift+P` 打开时输入框预置 `>` 为命令模式，`Mod+P` 打开时为文章模式；输入框以 `>` 开头即命令模式（D2）。
- 模糊匹配：输入的每个字符按顺序出现在目标中即算匹配，不区分大小写；评分优先连续匹配、词首匹配与靠前的匹配，同分按名称排序。匹配的字符位置交给界面以强调色标出。
- 命令模式匹配名称与来源；空输入时，本次运行中执行过的命令按最近顺序排在前面（最多 20 条，CMD-2），与其余命令之间留间距。
- 文章模式匹配 `workspace.index()` 的标题与文件名，选中后调用 `shell` 通过 `setArticleOpener(fn)` 设置的回调打开文章（`commands` 不依赖 `editor-host`）；索引在弹出框打开时获取，收到 `workspace:index-changed` 后标记为过期，下次打开时重新获取。结果最多显示 50 条。
- 键盘：上下键选择，Enter 执行，Esc 关闭（`docs/design.md` §全局交互）。

## 测试

- 模糊匹配的评分顺序与高亮位置。
- 最近使用的命令排在前面，只在本次运行中有效（CMD-2）。
- CMD-3 的每项操作都能在命令面板中找到并执行（端到端）。
- `Mod` 在三个平台的映射与显示；插件快捷键不能覆盖核心快捷键。
- 快速打开按标题与文件名都能找到文章（WS-4）。
