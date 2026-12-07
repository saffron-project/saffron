# shell Spec

模块：`frontend/src/shell/` · 需求：WS-1 ~ WS-3、UI-1 ~ UI-7、UPD-1 ~ UPD-3、PH-2、PL-3、PL-5 · 界面：`docs/design.md` §A1 ~ §A4、§B1、§B2、§B4、§C1、§C3、§D6、§D7、§设置页、§E1 ~ §E3

## 职责

界面外壳：启动流程、布局、侧边栏、文章列表、插件区与面板、底栏、专注模式、设置页、通知与对话框宿主、发布历史面板、主题应用，以及外置窗口的渲染入口。各界面的视觉与交互以 `docs/design.md` 对应小节为准，本 Spec 只定义状态与行为。

## 启动

启动顺序由 `frontend/src/main.ts` 编排，它是前端的组装入口，依次调用 `shell`、`editor-host`、`plugin-host`（与 Go 侧 `app` 的作用相同，图 1 中省略）。

1. 读取地址参数。所有窗口都先并行读取 `settings.getAll('core')`、`plugin.list()`、`platform.os()`，以便应用主题、渲染平台顶栏并识别插件；`window=plugin` 时随后进入 §外置窗口。
2. 主窗口继续并行读取 `appstate.get('layout')`、`appstate.get('library')`、`appstate.get('lastArticle')` 与 `app.consumeNotices()`（先订阅 `app:notice` 再拉取；启动通知只在队列或事件中投递一次）。
3. 应用主题（§主题）与布局，渲染外壳，并显示取出的启动通知。
4. 有 `library` 时 `workspace.open`；失败（文件夹已不存在）时进入 A4 并通知。有 `lastArticle` 且属于该文章库时 `editorHost.openArticle`（WS-1）；文章已不存在时进入「未打开文章」状态（A4-2）。
5. 文章可输入后调用 `app.markReady()`，再由 `main.ts` 调用 `pluginHost.start()`；没有打开文章时（首次启动或未恢复文章）在外壳首轮渲染后直接调用 `pluginHost.start()`，插件不等文章（PL-2）。

## 平台顶栏

`shell` 按 `platform.os()` 决定是否渲染 Windows 窗控按钮；布局与按钮行为的权威规则见 `docs/specs/core/app.md` §顶栏。

## 注册表

`plugin-host` 通过以下注册表把插件界面交给 `shell`，回调由 `shell` 在用户操作时调用；插件停用时 `plugin-host` 调用返回的注销函数。

```ts
export const registry: {
  panel(p: { id: string; pluginId: string; title: string; icon: string; window: boolean; onOpenWindow?(): void }): () => void;
  view(key: { pluginId: string; viewId: string }, tree: ViewNode, onAction: (a: ViewAction) => void): () => void;
  status(s: { id: string; pluginId: string; align: 'left' | 'right'; text: string; command?: string }): StatusHandle;
  settingsPage(p: { pluginId: string; name: string; decls: SettingDecl[]; viewId?: string; keywords: string[] }): () => void;
  publishTarget(t: { id: string; name: string }): () => void;   // 发布历史面板显示平台名
  dialog(d: DialogSpec, source: { pluginId?: string; windowId?: string }, onClose: (r: DialogResult) => void, onAction: (a: ViewAction) => void): { update(view: ViewNode): void; close(r: DialogResult): void };
  notify(n: { level: 'info' | 'error'; title: string; detail?: string; pluginId?: string }): void;
};

interface StatusHandle {
  update(text: string): void;   // 只更新文本，不改动顺序
  dispose(): void;
}

// plugin-host 调用的控制接口
export function openSettingsPage(pluginId?: string): void;
export function movePanelToWindow(panelKey: string): void;   // plugin-host 打开外置窗口后调用
export function restorePanel(panelKey: string): void;        // 外置窗口关闭且面板应回到插件区时调用
```

- 状态项带 `command` 时显示为可点击（悬停背景），点击经 `commands.execute` 执行该命令。
- 对话框的 `source.windowId` 缺失或为 `'main'` 时渲染在主窗口，否则渲染在对应外置窗口；目标外置窗口不存在时宿主应以 `not_found` 拒绝 `showDialog`，不得静默路由到别的窗口。同一插件的对话框排队规则见 `docs/specs/packages/plugin-api.md` §ctx。


## 核心命令的实现

`commands` 只提供注册表、快捷键分发与弹出框。`core.*` 命令全部由 `shell` 在启动时注册并实现；需要打开或保存文章时调用 `editor-host` 的公开接口，需要文件操作时调用 `bridge.workspace`，需要布局时直接修改自身状态。`core.openLibrary` 的流程为：先 `platform.pickFolder`，取消时完全中止；选中新目录后 `editorHost.flushAll()`，有保存失败或冲突时中止并通知；成功后 `editorHost.closeLibrary()`、`workspace.open`、写入 `appstate.library`，写作区进入未打开文章状态。`core.newArticle` / `core.newFolder` 按 `commands` Spec 的目录规则调用 `workspace`，新建文章后 `editorHost.openArticle(path, { isNew: true })`。

## 布局状态（UI-1、UI-2）

```ts
interface LayoutState {                        // 存于 appstate.layout
  articleList: { open: boolean; width: number };
  pluginArea: { width: number };
  panels: { id: string; open: boolean; height: number }[];   // 数组顺序即上下顺序；id 为 "core.history" 或 "<插件 id>/<面板 id>"
  sidebarOrder: string[];                      // 插件面板图标的顺序
}
```

- 默认值取自 `docs/design.md` §间距 的默认宽度；面板高度默认平分。拖动结束后 500 ms 写入 `appstate`。
- 面板全部关闭时插件区收起；文章列表也关闭时为「无插件开启」布局（UI-2、A2）。
- 面板首次打开时追加到 `panels` 末尾（UI-1 的「按打开顺序排列」）；新启用的插件的面板图标追加到 `sidebarOrder` 末尾；停用的插件从界面移除，但其在 `sidebarOrder` 与 `panels` 中的记录保留，重新启用后回到原位置。
- 文章列表、发布历史的图标固定在顶部，不参与拖动；设置图标固定在底部（B1）。
- 面板标题行可拖动调整上下顺序（UI-1）。

## 专注模式（UI-4）

- `core.toggleFocus` 或专注模式中按 Esc：进入时记住当前的文章列表与各面板开关，只保留写作区；退出时恢复。专注模式不写入 `appstate`。

## 文章列表（WS-2、WS-3）

- 数据来自 `workspace.tree()`，收到 `workspace:tree-changed` 时重新获取并保留展开状态与选中项；展开状态只保存在内存中。
- 新建、重命名（内联输入）、删除、在文件管理器中显示都执行对应的核心命令（`docs/specs/frontend/commands.md` §核心命令）；右键菜单按 B2。
- 删除当前文章：`editorHost` 收到 `document:removed` 后关闭文章。

## 写作区

- 写作区由 `shell` 提供容器交给 `editor-host`；正文上方的冲突提示（D6）由 `shell` 按 `editorHost.conflict` 渲染，按钮调用 `editorHost.resolveConflict`。
- 写作区与设置页主体共享 `main-surface` 视图过渡；宽度变化时旧 / 新画面填满过渡组高度，内容不按宽高比缩放，而是顶部居中裁剪，避免底边纵向跳动。
- `editorHost.errors` 有值时显示 D7 通知。
- 菜单项名称按平台：macOS「在访达中显示」，其他平台「在文件管理器中显示」。

## 发布历史面板（PH-2）

- 核心面板 `core.history`，内容为 `history.list(当前文章)`，按 C1 显示：平台名称取发布目标的 `name`（目标所属插件未安装时显示 `platform` 原值），账号显示记录中的 `account`。
- 刷新时机：切换文章、收到当前文章的 `document:meta-changed`、文章被外部修改后重新加载。
- 点击链接调用 `platform.openExternal`。
- 没有打开文章或没有记录时显示「暂无记录」。

## 底栏（SV-2、UI-5）

- 左侧为保存状态（`editorHost.status`，B4，失败原因用 `i18n.errorText`），右侧为插件状态项（按 `align` 与插件启用顺序）。
- 设置 `statusBar.visible` 为 `false` 时不渲染底栏；保存失败改为 D7 样式的通知，插件的 `setStatus` 照常接收但不显示。

## 设置页（UI-7）

- 主窗口中的独立视图，进入与返回按 `docs/design.md` §设置页。文章列表与设置导航共享 `files-pane` 视图过渡，两者位置与尺寸一致时左栏不得跳动。
- 通用（E1）：当前文章库（`[更改…]` 执行 `core.openLibrary`）、主题、编辑器插件、显示底栏，分别读写 `settings` 的 `theme`、`editor`、`statusBar.visible`；主题与编辑器的选项不超过 3 个时用分段选择，超过时用下拉框（与插件设置项的规则一致）。
- 通用（E1）的「更新」区域读取 `app.updateStatus()` 并订阅 updater 事件。主窗口启动后后台执行一次 `checkUpdate()`，失败只更新更新区域，不弹通知；发现新版本时底栏右侧显示「发现新版本 x.y.z」，点击进入设置页通用分类。用户在 E1 点击「下载并安装」才调用 `downloadUpdate()`；`ready` 后按钮调用 `restartUpdate()`。状态文案按 `docs/design.md` §E1；`unsupported` 且原因不是开发 / 未签名构建时显示「打开发布页」，点击调用 `platform.openExternal` 打开 latest Release。
- 插件管理（E2）：`plugin.list()` 的结果；开关调用 `plugin.setEnabled`，返回 `locked` 时开关复原；`[从文件夹安装…]` 用 `platform.pickFolder` 后 `plugin.installFromDir`；`[卸载]` 调用 `plugin.uninstall`。
- 插件设置（E3）：先渲染清单声明的设置项，再渲染插件的 `settingsPage` 视图。清单声明式设置项由 `shell` 按 `SettingDecl` 校验类型、枚举与数值范围后才调用 `settings.set`；非法值不写入并显示原因。
- 搜索：匹配核心设置项名称、插件清单中 `settings[].title` 与 `settingsPage.keywords`；只保留含匹配项的分类（UI-7）。
- 修改即写入 `settings`，各窗口收到 `settings:changed` 后生效，无需重启。

## 主题（PL-5）

- `theme` 为 `system` 时，按 `prefers-color-scheme` 在已启用主题中选第一个对应 `kind` 的主题，并监听系统切换；否则使用指定主题，该主题不可用时回退到 `system`。没有匹配的主题（如两个内置主题都停用）时不加载主题 CSS，界面按系统明暗使用 `ui-kit` 内置 fallback 变量（`docs/specs/frontend/ui-kit.md` §主题变量）。
- 应用：先并行加载指向 `/plugins/<id>/<css>?v=<插件版本>` 的新样式，加载成功后才替换 `<link id="theme">`；加载失败或超时保留当前主题。替换期间所有颜色按 `docs/design.md` §全局交互 同步过渡。外置窗口同样处理，因此覆盖主窗口与插件界面。插件资源另有 `Cache-Control: no-store` 兜底。
- `core.switchTheme` 打开列表，选项为「跟随系统」与已启用的全部主题。

## 通知与对话框

- 通知（D7 等）从右下角叠放，不抢焦点；启动时若收到 `app:notice`（如数据库损坏后重置）也按通知显示。插件出错的通知带「详情」「停用插件」（`docs/specs/frontend/plugin-host.md` §故障隔离）。布局连续过渡期间，通知保持原位，不受过渡画面的交叉淡化影响，并显示在过渡画面之上。
- 对话框宿主：同一时间只显示一个对话框，后来的排队；核心对话框（D3 等）与插件对话框共用。

## 外置窗口（UI-6、C3）

- 地址带 `window=plugin&plugin=<id>&view=<viewId>&windowId=<windowId>` 时，只渲染顶栏（插件面板标题）、该视图与底部的 `[回到插件区]`；应用同一主题。
- 加载后发送 `view:request`，之后按 `view:updated` 渲染。渲染时把地址中的 `windowId` 传给 `ui-kit` 的 `ViewRenderer`；`onAction` 把该 action 封装为 `view:action` 回传主窗口（`docs/specs/frontend/plugin-host.md` §视图）。
- 该插件的对话框经 `view:dialog` 路由到本窗口时在本窗口渲染（`docs/specs/frontend/plugin-host.md` §视图）。
- `[回到插件区]` 以地址中的 `windowId` 调用 `app.closePluginWindow`。

## 测试

- 重启后恢复文章库、上次的文章与光标（WS-1，端到端）。
- 文章列表：点击打开文章、文件夹展开 / 折叠、新建 / 重命名 / 删除后列表同步（WS-2、WS-3，端到端）。
- 布局尺寸、面板顺序与开关、图标顺序在重启后保持（UI-1、UI-2，端到端）；面板首次打开追加到末尾。
- 停用全部可停用插件后，文章列表与发布历史仍可开关（UI-2）。
- 专注模式从常规布局与「无插件开启」布局进入并退出后恢复原布局（UI-4）。
- 隐藏底栏后状态项不显示、插件功能正常（UI-5）。
- 打开与收起插件区的连续过渡期间，右下角通知保持完整可见并位于过渡画面之上。
- 设置搜索只保留含匹配项的分类；核心与插件设置修改后无需重启即生效（UI-7）。
- 进入与退出设置时，文章列表与设置导航形成同一个 `files-pane` 新旧视图过渡，且左栏位置与尺寸稳定（UI-7）。
- 发布历史面板随文章切换与追加记录刷新，点击链接调用系统浏览器（PH-2、PB-5）。
- 断网端到端：打开文章库、编辑、自动保存、字数统计、设置、主题与发布历史全部可用（NF-4）。
- 截图基线：`docs/design.md` §界面清单 中的每个界面，浅色与深色。


## 更新测试

- 内存后端模拟发现新版本：底栏出现「发现新版本 x.y.z」，E1 点击「下载并安装」后显示进度，收到 `update-ready` 后显示「重启完成更新」（UPD-1）。
- 模拟 `linux-package`：E1 不出现「下载并安装」，只出现「打开发布页」（UPD-3）。
