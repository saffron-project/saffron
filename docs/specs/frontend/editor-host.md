# editor-host Spec

模块：`frontend/src/editor-host/` · 需求：WS-1、WS-5、ED-3 ~ ED-5、ED-7、SV-1、SV-2 · 界面：`docs/design.md` §B3、§B4、§D6 · 架构：`docs/assets/architecture/modules.html` 图 4、图 5、图 8

## 职责

在写作区中加载编辑器插件（契约见 `docs/specs/packages/plugin-api.md` §编辑器插件），管理当前文章的打开、切换、自动保存、冲突与新建文章的命名，并把当前文章的内容提供给 `plugin-host`。本模块不渲染界面：保存状态、冲突提示（D6）与错误通知由 `shell` 订阅下面的状态后渲染（依赖方向见 `docs/assets/architecture/modules.html` 图 1）。

## 接口

```ts
type SaveStatus =
  | { kind: 'saved' }
  | { kind: 'saving' }
  | { kind: 'failed'; error: SaffronError }
  | { kind: 'paused' };                               // 冲突中，自动保存暂停（B4）

interface EditorError { pluginId: string; error: Error }

export function openArticle(path: string, opts?: { isNew?: boolean; cursor?: unknown }): Promise<void>;
export function closeArticle(): Promise<void>;
export function current(): { path: string; title: string } | null;
export function getContent(): Article | null;          // 含未保存的改动
export function flush(): Promise<void>;                // 立即保存当前文章
export function insertMarkdown(md: string): void;
export const status: Readable<SaveStatus>;
export const conflict: Readable<{ path: string } | null>;   // 当前文章处于冲突中时显示 D6
export function resolveConflict(choice: 'disk' | 'mine'): Promise<void>;
export const errors: Readable<EditorError | null>;          // 编辑器插件加载或运行出错，shell 显示 D7
export function setDropHandler(fn: (files: File[], article: ArticleRef) => Promise<string | undefined>): void; // 由 plugin-host 设置
export function onDidChangeCurrent(cb): () => void;
export function onDidChangeContent(cb): () => void;    // 合并 300 ms
```

## 行为

### 加载编辑器插件

- 读取设置 `editor`（`docs/specs/core/settings.md`），以 `import('/plugins/<id>/<main>')` 加载并调用 `createEditor`；设置指向的插件未启用或加载失败时，回退到内置编辑器并在 `errors` 中报告。
- 切换编辑器（ED-7）：先 `flush`，记下光标，销毁旧实例，用同一篇文章创建新实例；不同编辑器的 `saveState` 不通用，切换后撤销历史清空。
- 编辑器插件抛出的异常归到该插件并写入 `errors`（由 `shell` 显示 D7）；写作区保持最后一次成功渲染的内容。

### 打开与切换

1. 切换前对当前文章 `flush`，`saveState()` 存入内存缓存（最多 10 篇，最久未用的先清除，有未保存内容的不清除），然后 `document.close`；保存失败或处于冲突暂停时不关闭，等保存成功或冲突解决后再关闭。
2. `document.open(path)`，调用 `load(doc, 缓存的状态)`；缓存中记录的哈希与新打开的不一致时丢弃缓存的状态。各文章的撤销历史互不影响（ED-5）。
3. 恢复光标：来自参数或 `appstate.lastArticle`（WS-1）；之后 `focus()`。
4. 收到 `document:moved` 时更新当前路径；收到 `document:removed` 时关闭文章，写作区回到「未打开文章」（`docs/design.md` §A4）。

### 自动保存（SV-1）

- `markDirty` 后：若没有计划中的保存，计划在 1000 ms 后保存；保存执行时取 `getBody()` 与累积的元数据操作，调用 `document.save`。因此停止输入 1 秒后、或连续输入每 1 秒都会写入一次。
- 立即保存：切换文章、主窗口失焦（`blur`）、切换编辑器、收到 `app:flush`、发布前（`docs/specs/frontend/plugin-host.md` §发布）。
- 同一时间最多一个保存请求；请求进行中又变脏时，结束后立即再计划一次。
- 只有调用过 `markDirty` 的文章才会保存，打开后未编辑的文章不写回磁盘（ED-3）。
- 失败（SV-2）：状态为 `failed`，按 1、2、5、10、10……秒重试，直到成功或用户切换文章；切换文章时仍保留未保存的内容在缓存中并继续重试，底栏显示失败。
- `app:flush`：对所有有未保存内容的文章保存完后调用 `app.flushDone()`。

### 冲突（WS-5）

- 收到当前文章的 `document:external-change`：
  - 没有未保存改动且没有进行中的保存：重新 `document.open` 并 `load`，保持光标在相近位置。
  - 有未保存改动，或保存返回 `conflict`：状态为 `paused`，停止计划保存，`conflict` 置为当前文章（`shell` 在正文上方显示 D6）。
- `resolveConflict('disk')`（D6「使用磁盘版本」）：`document.open` 后 `load`，清除暂停。`resolveConflict('mine')`（「保留当前版本」）：以 `resolve: 'mine'` 保存，清除暂停。
- 暂停期间切换文章：保留暂停状态与未保存内容在缓存中，回到该文章时仍显示 D6；暂停不受 SV-1 的时限约束。

### 元数据

- `setMeta(key, value)` 累积为 `MetaOp`，随下一次保存发送；同一 key 只保留最后一次。
- 收到当前文章的 `document:meta-changed`：调用 `updateMeta(meta)`，不影响正文与撤销历史；累积中尚未发送的元数据操作仍在下一次保存时应用。

### 新建文章（ED-4）

- `core.newArticle`：`workspace.createArticle(dir)` 后 `openArticle(path, { isNew: true })`，焦点进入标题输入（`docs/design.md` §B2）。
- `isNew` 的文章在第一次 `titleCommitted(title)` 且标题非空时，调用 `workspace.rename(path, title, true)`，之后不再随标题改名；用户未输入标题就离开时保留「未命名」文件名。

### 光标（WS-1）

- 每次保存成功、切换文章、`app:flush` 时，把 `{ library, path, cursor: getCursor() }` 写入 `appstate.lastArticle`。

### 提供给插件

- `getContent()` 与 `onDidChangeContent` 用于 `ctx.workspace.getCurrentContent` / `onDidChangeContent`（字数统计等）；内容变化合并 300 ms 后通知一次。
- 粘贴 / 拖入的文件经编辑器插件的 `host.drop` 交给 `setDropHandler` 设置的处理函数（由 `plugin-host` 按 `ctx.editor.registerDropHandler` 汇总），返回的 Markdown 由编辑器插件插入；没有设置处理函数时返回 `undefined`。

## 测试

- 假定时器下：连续输入每约 1 秒保存一次，停止输入 1 秒后保存一次；失焦与切换立即保存（SV-1）。
- 打开后不编辑不保存（ED-3）。
- 保存失败后按退避重试，状态依次为 `failed` → `saving` → `saved`（SV-2）。
- 有未保存改动时外部修改 → `paused` 且超过 1 秒不保存；两个选择各自的结果（WS-5）。
- 切换文章后各自的撤销历史独立（ED-5）。
- 新建文章输入标题后按标题改名一次，之后修改标题不再改名（ED-4）。
- 收到 `meta-changed` 后正文与撤销历史不变（PH-1）。
