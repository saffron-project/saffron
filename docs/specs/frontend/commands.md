# commands Spec

模块：`frontend/src/commands/` · 需求：CMD-1 ~ CMD-3、WS-4、NF-1 · 界面：`docs/design.md` §全局交互（快捷键）、§D1、§D2

## 职责

命令注册表、快捷键分发、命令面板（D1）与快速打开（D2）。核心与插件的所有动作都以命令注册，菜单、按钮、快捷键与命令面板都通过执行命令触发。弹出框的占位符等界面文案取自 `i18n`（依赖方向见 `docs/architecture.md` §前端模块）。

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
  scope?: 'articleList';     // 只在对应作用域激活时响应快捷键
}

export function register(cmd: Command): () => void;
export function execute(id: string, ...args: unknown[]): Promise<unknown>;
export function list(): Command[];
export function openPalette(mode: 'commands' | 'files'): void;
export function setArticleOpener(fn: (path: string) => void): void;
export function setScope(scope: 'articleList', active: boolean): void;
```

## 核心命令（CMD-3）

| id | 名称 |
| --- | --- |
| `core.openLibrary` | 打开文章库 |
| `core.quickOpen` | 快速打开 |
| `core.commandPalette` | 命令面板 |
| `core.newArticle` | 新建文章 |
| `core.newFolder` | 新建文件夹 |
| `core.rename` | 重命名 |
| `core.delete` | 删除 |
| `core.reveal` | 在文件管理器中显示 |
| `core.toggleArticleList` | 开关文章列表 |
| `core.toggleHistory` | 开关发布历史面板 |
| `core.togglePanel.<插件 id>.<面板 id>` | 开关<面板名称>（每个插件面板一条，随插件启停增删） |
| `core.toggleFocus` | 进入 / 退出专注模式 |
| `core.openSettings` | 打开设置 |
| `core.openPluginManager` | 打开插件管理 |
| `core.switchTheme` | 切换主题（打开主题选择列表） |

各命令的快捷键分配以 `docs/design.md` §全局交互 的快捷键表为唯一权威（含 `core.rename` 在文章列表焦点下的 `F2`），本节不复述；`core.toggleFocus` 在专注模式中另可由 Esc 触发。

「插入图片」「发布当前卡片」「一键发布全部」由对应的内置插件注册（`docs/specs/plugins/image.md`、`docs/specs/plugins/quick-publish.md`）。

- `core.rename`、`core.delete` 作用于文章列表中的选中项；文章列表没有焦点时作用于当前文章。
- `core.newArticle` / `core.newFolder` 在文章列表的选中文件夹中创建；没有选中时在当前文章所在文件夹，再没有则在根目录。

## 快捷键

- 语法：`Mod+Shift+P`，修饰键 `Mod`、`Ctrl`、`Alt`、`Shift` 以 `+` 连接，最后为按键名。
- 匹配使用 `KeyboardEvent.code`（物理键位，不受键盘布局与 Shift 影响），不用 `key`：字母 `A` ~ `Z` 对应 `KeyA` ~ `KeyZ`，数字 `0` ~ `9` 对应 `Digit0` ~ `Digit9`，`,` 为 `Comma`，`-` 为 `Minus`，`.` 为 `Period`，`/` 为 `Slash`，另有 `Enter`、`Escape`、`F1` ~ `F12` 等同名 code。
- `Mod` 在 macOS 为 Cmd，其他平台为 Ctrl（NF-1）；命令面板按平台显示（macOS 用 `⌘⇧P`，其他平台用 `Ctrl+Shift+P`）。
- 分发：在 `window` 上以冒泡阶段监听 `keydown`。编辑器插件在自己的 DOM 上先处理按键并用 `preventDefault` 标记，因此顺序自然为：编辑器快捷键 → 核心命令 → 作用域命令 → 插件命令。`defaultPrevented` 的事件不再分发。编辑器插件不得占用核心命令的快捷键（编辑器契约，`docs/specs/packages/plugin-api.md` §编辑器插件）。
- 作用域命令：`core.rename` 等只在文章列表焦点下生效；`shell` 在文章列表获得 / 失去焦点时调用 `setScope('articleList', boolean)`，作用域不满足时快捷键不触发、面板中仍按可用显示。
- 冲突：先注册者生效，后注册者的快捷键忽略并记日志；插件快捷键不能覆盖核心快捷键。
- `F12` 是开发调试保留键：非 production 的 Wails 构建中，`shell` 在 `window` 的捕获阶段打开当前 WebView 开发者工具并阻止继续分发；它不参与命令注册、不出现在命令面板，编辑器与插件不得占用。macOS 还需要 `private_mac_apis` 开发构建（`docs/develop.md` §技术选型）。production 构建不安装该监听。
- 插件命令的可用状态不由宿主同步调用 Worker 求值：`plugin-host` 把插件通过 `CommandHandle.setEnabled` 推送的最近一次状态缓存起来，并包装成本接口的同步 `enabled()`；尚未推送时使用注册时的初始 `enabled`（缺省 `true`）。

## 命令面板与快速打开

- 同一个弹出框：`Mod+Shift+P` 打开时输入框预置 `>` 为命令模式，`Mod+P` 打开时为文章模式；输入框以 `>` 开头即命令模式（D2）。
- 模糊匹配：输入的每个字符按顺序出现在目标中即算匹配，不区分大小写；评分优先连续匹配、词首匹配与靠前的匹配，同分按名称排序。匹配的字符位置交给界面以强调色标出。
- 命令模式匹配名称与来源；空输入时，本次运行中执行过的命令按最近顺序排在前面（最多 20 条，CMD-2），与其余命令之间留间距。有输入时同样适用最近使用优先：评分相同的匹配中，本次运行中执行过的排在未执行过的前面。
- 文章模式匹配 `workspace.index()` 的标题与文件名，选中后调用 `shell` 通过 `setArticleOpener(fn)` 设置的回调打开文章（`commands` 不依赖 `editor-host`）；索引在弹出框打开时获取，收到 `workspace:index-changed` 后标记为过期，下次打开时重新获取。结果最多显示 50 条。
- 键盘：上下键选择，Enter 执行，Esc 关闭（`docs/design.md` §全局交互）。

## 测试

- 模糊匹配的评分顺序与高亮位置。
- 最近使用的命令排在前面，只在本次运行中有效（CMD-2）；有输入时同分最近优先。
- 快捷键以 `event.code` 匹配：布局无关（如 Shift+Digit8 在任何布局下都触发 `Mod+Shift+8`）。
- 编辑器内 `preventDefault` 的按键不再触发命令；编辑器未处理的按键正常分发。
- CMD-3 的每项操作都能在命令面板中找到并执行（端到端）。
- `Mod` 在三个平台的映射与显示；插件快捷键不能覆盖核心快捷键。
- 快速打开按标题与文件名都能找到文章（WS-4）。
