# ui-kit Spec

模块：`frontend/src/ui-kit/` · 需求：PL-2、PL-5 · 界面：`docs/design.md` §全局交互、§设计风格

## 职责

核心界面与插件视图共用的 Svelte 组件、声明式视图渲染器，以及主题变量的使用约定。视觉取值以 `docs/design.md` §设计风格 与 `docs/assets/design/prototype/style.css` 为准，实现后按 `docs/emphasis.md` §事项列表 第 6 条检查真实渲染。

## 主题变量

组件只通过以下 CSS 变量取色与字体，不写死颜色；主题插件负责提供（`docs/specs/plugins/themes.md`）。变量名沿用原型 `style.css`。

`ui-kit` 内置一份浅色 fallback：`frontend/src/ui-kit/fallback.css` 在 `:root` 上按下表声明浅色主题的全部变量，主题 CSS 在它之后加载、按变量覆盖。因此没有任何启用的主题时界面为浅色，主题缺少个别变量时对应变量也回退到浅色值。fallback 的取值与浅色主题插件以同一份设计为准（`docs/design.md` §色彩），实现时对照检查，不在本 Spec 复述。

| 变量 | 用途（对应 `docs/design.md` §色彩 / §字体） |
| --- | --- |
| `--bg` | 界面底色 |
| `--surface` | 面 |
| `--hover` | 悬停 / 选中背景、中性按钮、输入框 |
| `--title` | 标题文字、开关开启态 |
| `--text` | 正文文字 |
| `--muted` | 次要文字、图标 |
| `--faint` | 占位、禁用、拖动指示 |
| `--accent` | 强调色（含失败） |
| `--on-accent` | 强调色上的文字 |
| `--scrim` | 弹出层下的遮罩 |
| `--float` | 浮层阴影 |
| `--font` | 界面与正文字体 |
| `--font-bold` | 加粗文字字体 |
| `--mono` | 代码与快捷键字体 |

间距、圆角、动效时长等不随主题变化的取值由 `ui-kit` 自己定义为常量。滚动条样式按 `docs/design.md` §滚动条 实现；滑块颜色继承主题变量，并随主题切换同步过渡。

## 组件

| 组件 | 用于 | 要点 |
| --- | --- | --- |
| `Button` | 全部 | `primary`（每个界面最多一个）/ `neutral` / `text`；常规与小尺寸 |
| `Segmented`、`Toggle`、`Input`、`Select` | 设置页、卡片、表单 | 键盘可操作；`Input` 支持密码模式 |
| `Menu` | 右键菜单、`[...]` 菜单 | 多级菜单的开启延时、关闭延时与安全三角区按 `docs/design.md` §全局交互 |
| `List` | 文章列表、设置导航、可排序列表 | 悬停 / 选中背景；`sortable` 时支持拖动排序，按钮与输入控件不触发拖动 |
| `Card` | 发布卡片 | 唯一一层可见的面 |
| `Palette` | 命令面板、快速打开 | 匹配字符以强调色标出 |
| `Dialog` | 核心与插件对话框 | 默认焦点、`dismissible`、忙碌按钮 |
| `Toast` | 通知 | 右下角叠放，不抢焦点 |
| `Splitter` | 区域与面板之间 | 悬停才显示拖动指示 |
| `Icon` | 全部 | Reicon Outline，规格按 `docs/design.md` §图标 |

## 视图渲染

- `ViewRenderer` 把 `ViewNode`（`docs/specs/packages/plugin-api.md` §声明式视图）映射到上表组件；未知节点类型渲染为空并记日志，不影响其他节点。调用方必须传入当前渲染位置的 `windowId`（主窗口为 `'main'`）与 `onAction` 回调；`ui-kit` 不自行判断窗口、不依赖 `plugin-host`。
- 文本一律作为纯文本渲染，不解析 HTML。
- 用户操作转换为 `ViewAction` 交给调用方传入的 `onAction`，`windowId` 一律取调用方传入的当前渲染位置；`selectable` 卡片的点击与键盘焦点变化回传 `select`；`input` 的 `change` 在输入停止 300 ms 后或失焦时发出，`submit` 在对话框按钮或输入框中按 Enter 时发出。
- 再次渲染同一 `viewId` 时按节点 `id` / `key` 复用组件，以此实现契约要求的保留焦点、输入内容与滚动位置（`docs/specs/packages/plugin-api.md` §声明式视图）。

## 测试

- 每种视图节点的渲染与操作回传：在 Playwright 界面测试中用一个测试页渲染全部节点（不引入 jsdom 等 DOM 模拟依赖）；视图树比对、`ViewAction` 转换等纯逻辑用 Vitest 测试。
- 多级菜单的延时与安全三角区：与原型 `?s=B2&test=menu` 相同的自检用例。
- 截图对比：每个组件在浅色、深色主题下的 Playwright 截图基线。
