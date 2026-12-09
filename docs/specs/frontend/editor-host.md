# editor-host Spec

模块：`frontend/src/editor-host/` · 需求：WS-1、WS-5、ED-3 ~ ED-5、ED-7、SV-1、SV-2 · 界面：`docs/design.md` §B3、§B4、§D6 · 架构：`docs/assets/architecture/modules.html` 图 4、图 5、图 8（修改模块边界、插件机制或数据流时必读）

## 职责

在写作区中加载编辑器插件（契约见 `docs/specs/packages/plugin-api.md` §编辑器插件），管理文章的打开、切换、自动保存、冲突与新建文章的命名，并把文章内容提供给 `plugin-host`。本模块不渲染界面：保存状态、冲突提示（D6）与错误通知由 `shell` 订阅下面的状态后渲染（依赖方向见 `docs/architecture.md` §前端模块）。

## 脏文章模型

本模块为每篇打开过的文章维护一条跟踪记录：

```ts
interface Tracked {
  path: string;
  rootEpoch: number;         // 打开时的文章库代际
  writeToken: string;        // 打开时取得的文件身份令牌，随 document:moved 迁移
  baseHash: string;          // 编辑器内容所基于的磁盘版本，随保存成功与 meta-changed 更新
  body: string;              // 最近一次成功捕获的正文（含已捕获的未保存改动）
  baseMeta: Record<string, unknown>; // baseHash 对应磁盘版本的完整 meta；FullMeta 由它应用 metaOps 得到
  metaOps: MetaOp[];         // 尚未写入的元数据操作
  revision: number;          // 正文或元数据每次变脏时递增
  inFlight?: {               // 进行中的保存快照；保存开始后新的修改不改写该快照
    revision: number;
    body: string;
    metaOps: MetaOp[];
    fullMeta: Record<string, unknown>;
    baseHash: string;
    rootEpoch: number;
    writeToken: string;
  };
  saveState: unknown;        // 编辑器插件的撤销历史等
  state: 'clean' | 'dirty' | 'saving' | 'failed' | 'paused';
  retryCount: number;
}
```

- 当前编辑器可能延迟到 300 ms 内容通知、保存快照、切换或显式读取时才序列化正文，以减少每次按键的全量序列化；这些消费边界必须捕获当时正文。编辑器插件 `load()` 未成功前，宿主不得把仍显示的旧文档内容、元数据、标题或拖放结果归属到新文章记录。正文序列化失败时保留最近一次成功捕获的正文并报告插件错误；若当前编辑器仍渲染该文章，切换文章或替换编辑器必须推迟到捕获成功，避免销毁唯一可见副本。
- 文章切走后只要还有未保存内容（`dirty` / `failed` / `paused`），记录就保留，`document.close` 推迟到保存成功或冲突解决之后，外部修改监视因此不中断。背景文章的正文保存在记录中，后台保存直接用它，不需要重新打开编辑器。
- 干净的记录只保留 `saveState` 缓存（最多 10 篇，最久未用的先清除，脏记录不参与清除）。
- 重新打开有脏记录的文章时，编辑器载入记录中的正文与 `saveState`（撤销历史保留，ED-5），而不是磁盘内容。

## 接口

```ts
// SaffronError 从 @saffron/plugin-api import（docs/specs/packages/plugin-api.md §共享错误）

type SaveStatus =
  | { kind: 'saved' }
  | { kind: 'saving' }
  | { kind: 'failed'; error: SaffronError }
  | { kind: 'paused' };                               // 冲突中，自动保存暂停（B4）

interface EditorError { pluginId: string; error: Error }

export function openArticle(path: string, opts?: { isNew?: boolean; cursor?: unknown }): Promise<void>;
export function closeArticle(): Promise<void>;
export function closeLibrary(): Promise<void>;   // 切换文章库前使用；有未保存或冲突记录时拒绝
export function current(): { path: string; title: string } | null;
export function getContent(): Article | null;          // 当前文章，含未保存改动；meta 为 baseMeta 应用 metaOps 的结果
export function flush(path?: string): Promise<void>;   // 立即保存；无参数为当前文章，有参数可为背景文章
export function flushAll(): Promise<void>;             // 保存全部脏文章（退出前）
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

- 读取设置 `editor`（`docs/specs/core/settings.md`），以 `import('/plugins/<id>/<main>?v=<插件版本>')` 加载并调用 `createEditor`（版本号避免插件升级后仍命中模块缓存）；设置指向的插件未启用或加载失败时，回退到内置编辑器并在 `errors` 中报告。
- 切换编辑器（ED-7）：订阅 `settings:changed` 与 `plugin:changed`；当前编辑器被停用、设置改变或当前编辑器插件的版本变化（插件市场更新，MK-7）时，先 `flush`，记下光标，销毁旧实例，选择设置指向且已启用的编辑器，不可用时按 `plugin.list()` 顺序回退到第一个启用的编辑器插件，并用同一篇文章创建新实例。不同编辑器的 `saveState` 不通用，切换后撤销历史清空；版本变化时新版本经不同的 `?v=` 地址重新 `import`，旧版本的 ES 模块无法卸载，留在内存中直到重启（接受）；没有可用编辑器时写作区显示错误状态并保留后台脏记录。
- 编辑器插件抛出的异常归到该插件并写入 `errors`（由 `shell` 显示 D7）；写作区保持最后一次成功渲染的内容。

### 打开与切换

1. 切换前对当前文章 `flush`；当前文章的记录按 §脏文章模型 处理（脏的保留跟踪并推迟 `document.close`，干净的关闭并缓存 `saveState`）。
2. `document.open(path)`，建立或更新跟踪记录：保存 `doc.rootEpoch`、`doc.writeToken`、`doc.hash` 与 `doc.meta` 作为初始 `rootEpoch`、`writeToken`、`baseHash`、`baseMeta`，然后调用 `load(doc, 缓存的状态)`；有脏记录时按 §脏文章模型 载入记录内容；只有 `saveState` 缓存且记录哈希与新打开的不一致时丢弃缓存的状态。各文章的撤销历史互不影响（ED-5）。
3. 恢复光标：来自参数或 `appstate.lastArticle`（WS-1）；之后 `focus()`。
4. 收到 `document:moved` 时更新受影响记录与当前路径；收到 `document:removed` 时，当前文章关闭、写作区回到「未打开文章」（`docs/design.md` §A4），背景文章的记录丢弃（文件已不存在，未保存内容无法再写入；删除经回收站可恢复文件本身，WS-3）。

### 自动保存（SV-1）

- 正文变化调用 `markDirty`，`setMeta` 本身也会把该文章标脏；每次标脏都递增 `revision`。若没有计划中的保存，计划在 1000 ms 后保存；保存执行时把当时的正文、元数据操作、由 `baseMeta` 与这些操作合成的 `fullMeta`、`baseHash`、`rootEpoch`、`writeToken` 复制到 `inFlight` 快照，再调用 `document.save`。保存开始后继续输入或修改元数据只更新最新记录并递增 `revision`，不改写快照。若 `document` 识别出磁盘后继只是它自己的 front matter 写入，保存会在该后继上重放，不进入用户冲突。因此停止输入 1 秒后、或连续输入每 1 秒都会写入一次。背景文章的脏记录按计划同样保存，不限于当前文章。
- 立即保存：切换文章、主窗口失焦（`blur`）、切换编辑器、收到 `app:flush`、发布前（`docs/specs/frontend/plugin-host.md` §发布）。
- 同一篇文章同一时间最多一个保存请求；请求进行中又变脏时，`state` 保持 `saving`，结束后比较最新 `revision` 与快照 `revision`，不同则立即再计划一次。
- 只有正文调用过 `markDirty` 或元数据调用过 `setMeta` 的文章才会保存，打开后未编辑的文章不写回磁盘（ED-3）。
- 保存成功后：`baseHash` 更新为返回的新哈希，`baseMeta` 更新为返回的实际写入 `meta`。若最新 `revision` 等于快照 `revision`，清空 `metaOps` 并置为 `clean`；否则保留当前 `metaOps` 并置为 `dirty`，立即再计划保存（`set` / `delete` 重复应用是幂等的）。不是当前文章且没有未保存内容的，`document.close` 并只保留 `saveState` 缓存。
- 失败（SV-2）：记录置为 `failed`，按 1、2、5、10、10……秒重试直到成功或冲突；切换文章不中断重试。正文序列化失败时不得用旧正文生成保存快照，也不得把记录置为 `clean`；同样进入 `failed` 并按退避重试。`status` 汇总全部跟踪记录：当前文章的状态优先，否则任一背景记录为 `failed` 时整体显示 `failed`。

### flush 与退出前保存

- `flush(path)`：先等待该文章当前 in-flight 保存完成；若保存期间又变脏，继续执行随后的保存，直到该文章没有未保存正文或元数据为止。当前文章立即按计划保存；背景脏记录用记录中的正文、`baseHash` 与元数据操作保存；干净或未跟踪的路径直接成功。保存失败以原错误拒绝；记录为 `paused`（冲突中）时以 `conflict` 拒绝——调用方（如发布）必须中止（`docs/specs/frontend/plugin-host.md` §发布）。
- `flushAll()`：并发或串行尝试保存全部脏记录（实现可自选顺序），全部成功才解决；任何一篇失败或冲突时都继续尝试其余文章，然后以第一个错误拒绝。`app:flush` 捕获该拒绝：单篇失败不阻塞其他文章，失败的记录日志后照常 `flushDone`（退出不因此取消，`docs/specs/core/app.md` §退出）。
- `closeLibrary()`：只用于切换文章库。调用前必须已成功 `flushAll()`；若仍有 `dirty` / `failed` / `paused` / `saving` 记录则以 `conflict` 拒绝。成功后关闭当前编辑器文档、对所有仍打开的路径调用 `document.close`、清空全部跟踪记录与 `saveState` 缓存，写作区回到「未打开文章」。它不得跨文章库复用旧路径或保存状态。

### 冲突（WS-5）

- 收到某篇文章的 `document:external-change`：
  - 该文章没有未保存改动且没有进行中的保存：若是当前文章，重新 `document.open` 并 `load`，保持光标在相近位置；背景干净记录的 `saveState` 缓存作废。
  - 有未保存改动，或保存返回 `conflict`：记录置为 `paused`，停止计划保存；当前文章的 `conflict` 置位（`shell` 在正文上方显示 D6）。
- `resolveConflict('disk')`（D6「使用磁盘版本」）：`document.open` 后以磁盘内容 `load`，清除暂停，丢弃未保存改动。`resolveConflict('mine')`（「保留当前版本」）：以 `resolve: 'mine'` 保存，成功后清除暂停。
- 暂停期间切换文章：记录保留在后台；回到该文章时仍显示 D6；暂停不受 SV-1 的时限约束。

### 元数据

- `setMeta(key, value)` 累积为该文章记录的 `MetaOp`，随下一次保存发送；同一 key 只保留最后一次。
- 收到 `document:meta-changed {path, meta, fromHash, hash}`：受影响记录的 `baseHash` 等于 `fromHash` 时更新为 `hash`，并把 `baseMeta` 替换为事件中的磁盘版本 `meta`；不等说明磁盘已被外部修改，保留旧值，下一次保存按冲突处理（`docs/specs/core/document.md` §front matter 更新）。当前文章额外调用 `updateMeta(meta)`，不影响正文与撤销历史；尚未发送的 `metaOps` 仍在更新后的 `baseMeta` 上重放，用户自己的修改优先，不被事件覆盖。

### 新建文章（ED-4）

- `shell` 的 `core.newArticle` 以 `{ isNew: true }` 打开新文章后，焦点进入标题输入（`docs/design.md` §B2）。
- `isNew` 的文章在第一次 `titleCommitted(title)` 且标题非空时，清洗标题后调用 `workspace.rename(path, 清洗结果, true)`，之后不再随标题改名；用户未输入标题就离开时保留「未命名」文件名。
- 清洗规则：`/ \ : * ? " < > |` 与控制字符替换为 `-`，去掉首尾空白与结尾的 `.`；结果为空则不 rename。

### 光标（WS-1）

- 只有当前文章的保存成功、切换文章、`app:flush` 时，才把 `{ library, path, cursor: getCursor() }` 写入 `appstate.lastArticle`；背景文章保存成功不更新 `lastArticle`。

### 图片解析

编辑器插件同步调用 `host.resolveImage(ref)`，按顺序：

1. `http:` / `https:` / `data:` 地址：原样返回。
2. 其他视为相对当前文章的引用：按 `docs/specs/packages/plugin-api.md` §相对引用的解析 归一化为文章库内路径；返回 `null`、或不是图片扩展名（`docs/specs/core/workspace.md` §资源路由）时返回空串，编辑器按加载失败显示占位（ED-6）。
3. 合法时返回 `/library/<路径>`，路径逐段百分号编码。

### 提供给插件

- `getContent()` 与 `onDidChangeContent` 用于 `ctx.workspace.getCurrentContent` / `onDidChangeContent`（字数统计等）；内容变化合并 300 ms 后通知一次。
- 粘贴 / 拖入的文件经编辑器插件的 `host.drop` 交给 `setDropHandler` 设置的处理函数（由 `plugin-host` 按 `ctx.editor.registerDropHandler` 汇总并预检），返回的 Markdown 由编辑器插件插入；没有设置处理函数时返回 `undefined`。

## 测试

- 假定时器下：连续输入每约 1 秒保存一次，停止输入 1 秒后保存一次；失焦与切换立即保存（SV-1）。
- 打开后不编辑不保存（ED-3）。
- 保存失败后按退避重试，状态依次为 `failed` → `saving` → `saved`（SV-2）。
- 有未保存改动时外部修改 → `paused` 且超过 1 秒不保存；两个选择各自的结果（WS-5）。
- 无未保存改动时外部修改 → 自动重新加载（WS-5）。
- 背景脏文章：切走后继续重试；`flush(path)` 用记录内容保存；重新打开时恢复未保存内容与撤销历史（SV-2、ED-5）。
- `flush` 遇到冲突以 `conflict` 拒绝（发布中止的依据）。
- `app:flush` 保存全部脏文章后调用 `flushDone`；`flushAll` 任一失败时拒绝但仍尝试其余文章（SV-1，端到端：强制结束进程最多丢失约 1 秒输入）。
- 新建文章输入标题后按标题改名一次（含 `/` 等字符的清洗），之后修改标题不再改名（ED-4）。
- 收到 `meta-changed` 且 `fromHash` 匹配时正文与撤销历史不变、`baseHash` 与 `baseMeta` 更新；不匹配时下一次保存返回冲突（PH-1、WS-5）。
- `resolveImage`：网络地址原样、相对路径换算、越界与非图片返回空串（ED-6）。
- 当前编辑器插件更新到新版本后：先保存，再以带新 `?v=` 的地址重建编辑器，光标恢复、撤销历史清空、无需重启；重建失败回退到原版本（MK-7）。
