# plugin-api Spec

模块：`packages/plugin-api/`（npm 包 `@saffron/plugin-api`） · 需求：PL-1 ~ PL-5、PB-1、PH-3、UI-6、UI-7、NET-2 · 架构：`docs/architecture.md` §插件机制

## 职责

插件与核心之间的契约：清单格式、Worker 插件的 `ctx` API、共享错误、声明式视图节点、编辑器插件契约、主题插件契约、发布目标契约。包内提供这些类型与 Worker 端运行时（RPC、心跳应答、错误上报），插件打包时把运行时一并打入。

本 Spec 是这些契约的唯一定义。`site/` 的插件开发文档只是使用指南，两者不一致时以本 Spec 为准并修正文档。

## 打包约束

- `main` 必须是**单文件 bundle**：不得出现裸包名（如 `@saffron/plugin-api`）或相对路径的 `import`；运行时依赖全部打入。资源（图片、wasm 等）以 `/plugins/<id>/<路径>` 的绝对地址加载。
- 插件的界面文案使用中文（NF-6）。
- 插件包（插件市场与 URL 安装，MK-9、MK-10）：把插件目录的内容（不含外层文件夹）打成 zip，根目录直接是 `saffron-plugin.json`；不含符号链接；大小与文件数上限见 MK-10。发布到插件市场时以 GitHub Release asset 上传，Release 标签为 `v<version>`，与清单 `version` 一致。

## 共享错误

`@saffron/plugin-api` 导出 `ErrorCode` 与 `SaffronError`，它们是 TypeScript 侧的唯一定义；核心前端与插件都从这里 import。`ErrorCode` 的取值唯一权威清单是 `docs/specs/core/apperr.md` §错误码，新增错误码时同步更新本类型与 `docs/specs/frontend/i18n.md`。

```ts
type ErrorCode =
  | 'invalid' | 'not_found' | 'already_exists' | 'outside_library'
  | 'conflict' | 'io' | 'network' | 'timeout' | 'unsupported' | 'locked' | 'internal';

type ErrorParams = Record<string, string | number | boolean>;

class SaffronError extends Error {
  readonly code: ErrorCode;
  readonly detail?: string;
  readonly params?: ErrorParams;
  constructor(code: ErrorCode, message: string, detail?: string, params?: ErrorParams);
}
```

跨 Worker 传递的错误不依赖类实例保持身份：接收方按 `{code, message, detail, params}` 重建 `SaffronError`；没有 `code` 时按 `internal` 处理。`params` 是机器可读的本地化参数（如 `{ limitMB: 20 }`），只能含字符串、数字或布尔值；`message` 与 `detail` 是诊断信息，不保证是用户可读中文。

## 清单

插件目录根部的 `saffron-plugin.json`：

```ts
interface Manifest {
  id: string;            // 小写，点分，如 "saffron.wordpress"；正则 ^[a-z0-9]+(\.[a-z0-9-]+)+$
  name: string;          // 显示名称，如 "WordPress"
  version: string;       // semver
  apiVersion: 1;         // 本 Spec 的版本；不匹配的插件不能启用
  type: 'editor' | 'publish' | 'feature' | 'theme';
  minAppVersion?: string; // semver；应用版本低于它时清单无效、不可启用（MK-4）
  author?: string;        // 插件市场与 D8 中显示的作者
  description?: string;   // 插件市场简介，纯文本，不超过 200 字符（MK-3）
  repository?: string;    // https 仓库地址，插件市场收录时必须与登记一致
  main?: string;         // 入口文件，相对插件目录；editor / publish / feature 必填，theme 不得提供
  contributes?: Contributes;
}

interface Contributes {
  commands?: { id: string; title: string; keybinding?: string }[];  // id 必须以完整插件 id 开头，如 "saffron.wordpress.addAccount"
  settings?: SettingDecl[];
  settingsPage?: { view: string; keywords?: string[] };             // 插件自己的设置页视图（E3）；view 为视图 id
  panels?: { id: string; title: string; icon: string; window?: boolean }[]; // 每个面板在侧边栏有一个图标；window 为 true 时可移到外置窗口
  statusItems?: { id: string; align: 'left' | 'right' }[];
  publishTargets?: PublishTargetDecl[];
  editor?: { name: string };                                        // type 为 editor 时必填；一个插件一个编辑器
  themes?: { id: string; name: string; kind: 'light' | 'dark'; css: string }[]; // type 为 theme 时必填
}
```

- 类型与贡献点必须匹配：`contributes.editor` 只允许且必须出现在 `type: 'editor'`；`contributes.themes` 只允许且必须出现在 `type: 'theme'`；`publishTargets` 只允许出现在 `type: 'publish'`；`theme` 不得声明需要运行代码的贡献点；`editor` 插件不创建 Worker，MVP 中不得声明 Worker 贡献点（命令、面板、状态项、设置页、发布目标）。
- 命令以外的局部 id（面板、状态项、视图、主题）：正则 `^[a-z0-9-]+$`，不得含 `.` `/`，因此 `<插件 id>/<面板 id>` 与 `<插件 id>.<命令名>` 都能无歧义拆分。同一插件内命令、面板、状态项、主题、设置 key 与发布目标 id 各自不得重复；同一发布目标内 `setup` 与 `options` 的 key 共用 `PublishRequest.options` 命名空间，不得重复；`dialog` 是保留视图 id，清单不得使用。命令 id 必须是 `<pluginId>.<非空命令名>`。
- `main`、主题 `css` 与 SVG 图标路径必须是插件目录内的相对路径，不得以 `/` 开头，不得含 `\`、`.`、`..` 段。
- 注册了未在清单中声明的命令、面板或发布目标：拒绝注册并归入该插件的错误（PL-4）；声明了却没有注册实现的命令，执行时报错并归到该插件。
- `keybinding` 语法与核心快捷键相同（`docs/specs/frontend/commands.md` §快捷键）；与已有快捷键冲突时插件的绑定不生效，命令面板中不显示该快捷键。
- `icon`：`reicon:<名称>` 使用核心内置的 Reicon 图标（`docs/design.md` §图标），或相对插件目录的 SVG 文件路径。

### 设置项

```ts
type SettingDecl =
  | { key: string; title: string; type: 'boolean'; default: boolean }
  | { key: string; title: string; type: 'string'; default: string; placeholder?: string }
  | { key: string; title: string; type: 'number'; default: number; min?: number; max?: number }
  | { key: string; title: string; type: 'enum'; default: string; options: { value: string; label: string }[] };
```

核心按声明生成 E3 中的设置行（选项不超过 3 个用分段选择，否则用下拉框）。设置搜索（UI-7）匹配 `title` 与 `settingsPage.keywords`。凭据不得作为设置项保存，使用 `ctx.secrets`。

### 发布目标声明

```ts
interface PublishTargetDecl {
  id: string;              // 写入发布记录的 platform 字段；如 "wordpress"
  name: string;            // 卡片与 D4 中显示的平台名
  mode: 'api' | 'copy';    // PB-1；copy 由用户粘贴发布（PB-1）
  needsAccount: boolean;   // false 时 D4 跳过选账号（PB-2）
  setup?: { key: string; title: string; type: 'string'; default: string; placeholder?: string }[]; // 添加卡片时收集并随卡片保存的字符串配置，如 CP-2 的网页 URL
  options?: { key: string; choices: { value: string; label: string }[]; default: string }[]; // 卡片上的发布选项，如 WP-4 的草稿 / 公开
}
```

`setup` 是添加卡片时一次性填写的目标配置；`options` 是卡片上可反复切换的发布选项。两者的值都随卡片保存，并在每次发布时通过 `PublishRequest.options` 传给目标插件。两类 key 都必须是非空字符串，且不得以 `$` 开头、不得为 `__proto__` / `prototype` / `constructor`：这些名称会击穿表单对象的自有属性或 RPC 编解码中的回调与字节标记。`setup` 的 `placeholder` 省略或必须是字符串。

目标 id 在各插件间必须唯一；不同插件声明相同 id 时，先启用者保留，后启用者的该目标注册失败并归入该插件的错误（不影响插件的其他能力）。

## Worker 插件

### 入口

```ts
import { definePlugin } from '@saffron/plugin-api';

export interface PluginDefinition {
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}
export function definePlugin(def: PluginDefinition): PluginDefinition;

export default definePlugin({
  async activate(ctx) {
    // 注册命令、发布目标与视图实现
  },
  deactivate() {
    // 可选；宿主最多等待 2 秒
  },
});
```

本 Spec 中的接口类型除非另有说明，都是 `@saffron/plugin-api` 的命名导出；核心前端可以纯类型 import，插件打包时按 §打包约束 把运行时打入单文件。

`activate` 中注册清单声明的命令、发布目标与视图的实现。

### ctx

所有返回 `Promise` 的方法经 RPC 调用核心；`Disposable.dispose()` 撤销注册。插件停用时核心撤销全部注册，插件无需自行清理。函数参数（回调与实现对象）由运行时转换为回调引用，跨 Worker 调用的协议见 `docs/specs/frontend/plugin-host.md` §RPC 协议。

```ts
interface Disposable { dispose(): void }
interface CommandHandle extends Disposable {
  setEnabled(enabled: boolean): void;  // 插件主动推送可用状态；宿主缓存供命令系统同步读取
}

interface PluginContext {
  readonly pluginId: string;

  commands: {
    register(id: string, def: { run(): unknown | Promise<unknown>; enabled?: boolean }): CommandHandle;
  };

  settings: {
    get<T>(key: string): T;                                   // 同步，读取激活时下发并随变更更新的快照，已补默认值
    onDidChange(cb: (key: string, value: unknown) => void): Disposable;
  };

  storage: {                                                  // 本插件的键值存储，值须可 JSON 序列化；顶层 null 不允许
    get<T>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };

  secrets: {                                                  // 系统钥匙串，只能访问本插件的条目
    get(key: string): Promise<string | undefined>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };

  workspace: {
    current(): Promise<ArticleRef | null>;                    // 写作区当前文章
    onDidChangeCurrent(cb: (a: ArticleRef | null) => void): Disposable;
    getCurrentContent(): Promise<Article | null>;            // 含未保存的改动
    onDidChangeContent(cb: (a: Article) => void): Disposable; // 当前文章内容变化，合并 300 ms 内的变化
    onDidChangeMeta(cb: (path: string) => void): Disposable;  // 任意文章的 front matter 被核心更新（如追加发布记录）
    readFile(path: string): Promise<Uint8Array>;              // 文章库内的文件
    resolve(articlePath: string, ref: string): string | null; // 文章中的相对引用 → 文章库路径；URL 或越界返回 null
    writeAsset(articlePath: string, fileName: string, data: Uint8Array): Promise<string>; // 返回相对文章的引用
    pickFiles(opts: { title: string; exts?: string[]; multiple?: boolean }): Promise<PickFilesResult>;
  };

  publishHistory: {                                           // PH-3：只读与追加
    list(path: string): Promise<PublishRecord[]>;             // 按时间倒序
    add(path: string, record: PublishRecord): Promise<void>;
  };

  publish: {
    registerTarget(id: string, impl: PublishTargetImpl): Disposable; // id 须在本插件清单的 publishTargets 中
    list(): Promise<TargetInfo[]>;                            // 所有已启用插件的发布目标
    onDidChangeTargets(cb: () => void): Disposable;
    notifyAccountsChanged(targetId: string): void;             // 目标插件在账号增删或失效后调用；fire-and-forget
    listAccounts(targetId: string): Promise<Account[]>;
    addAccount(targetId: string, opts?: { windowId?: string }): Promise<Account | null>; // 用户取消返回 null；windowId 缺省为 'main'
    run(targetId: string, req: RunRequest, onProgress?: (text: string) => void): Promise<PublishResult>;
  };

  net: {
    fetch(url: string, init?: FetchInit): Promise<FetchResponse>; // 经 Go netproxy，无 CORS 限制
  };

  clipboard: {
    write(c: { text: string; html?: string }): Promise<void>;
  };

  shell: {
    openExternal(url: string): Promise<void>;                 // http / https / mailto
  };

  ui: {
    setView(viewId: string, tree: ViewNode): void;            // viewId 为面板 id、settingsPage.view 或对话框内的视图
    onAction(viewId: string, cb: (a: ViewAction) => void): Disposable;
    openWindow(panelId: string): Promise<void>;               // 把面板移到外置窗口（UI-6）
    closeWindow(panelId: string): Promise<void>;              // 关闭外置窗口并回到插件区
    onDidCloseWindow(cb: (panelId: string) => void): Disposable;
    setStatus(itemId: string, item: { text: string; command?: string } | null): void; // null 清除；command 为已注册的命令 id，点击时执行
    showDialog(d: DialogSpec, opts?: { windowId?: string }): Promise<DialogResult>; // windowId 缺省为 'main'
    updateDialog(view: ViewNode): void;                       // 更新本插件当前对话框的视图
    closeDialog(result: DialogResult): void;                  // 关闭本插件当前对话框
    notify(n: { level: 'info' | 'error'; title: string; detail?: string }): void;
    openSettings(pluginId?: string): Promise<void>;           // 打开设置页并定位到该插件（默认本插件）
  };

  editor: {
    insertMarkdown(md: string): Promise<void>;                // 在当前文章的光标处插入
    registerDropHandler(opts: { mimeTypes: string[] }, handler: DropHandler): Disposable; // 粘贴与拖入
  };
}

interface PickFilesResult {
  files: { name: string; data: Uint8Array }[];
  skipped: { name: string; reason: 'too_large' | 'unreadable' }[]; // 用户取消时两者均为空数组
}

interface ArticleRef { path: string; title: string }
interface Article { path: string; title: string; meta: Record<string, unknown>; body: string }
// title 取非空的 meta.title，缺失或为空时为文件名（不含 .md）

interface PublishRecord { platform: string; account: string; at?: string; url: string; id?: string; status?: string }
// 字段含义见 docs/specs/core/history.md §记录格式

interface ProxyConfig {
  mode: 'inherit' | 'direct' | 'custom'; // custom 使用 url；direct 不使用代理；inherit 继续看更低优先级的默认代理来源
  url?: string;
  noProxy?: string;
}

interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array | { multipart: { name: string; fileName?: string; contentType?: string; data: string | Uint8Array }[] };
  timeoutMs?: number;
  responseType?: 'text' | 'json' | 'bytes';
  proxy?: ProxyConfig; // 本次请求的代理；优先级为这里 > Saffron 全局代理 > 环境变量 > Windows 系统代理（NET-2）
}
interface FetchResponse { status: number; headers: Record<string, string>; body: unknown } // text 为 string，bytes 为 Uint8Array，json 为解析后的 JSON 值；调用方按请求的 responseType 收窄
```

### 相对引用的解析

`ctx.workspace.resolve(articlePath, ref)` 是纯字符串处理，在 Worker 运行时本地完成，不经 RPC：

1. `ref` 为 `http:` / `https:` / `data:` / `#` 开头、以 `/` 或 `//` 开头，或含任意 URI scheme（`<字母数字开头>:…`）：返回 `null`（不是库内相对文件）。
2. 百分号解码一次；非法百分号序列、含 `\` 或解码后含控制字符：返回 `null`。
3. 以 `articlePath` 所在目录为基准按 `/` 拼接，逐段归一化：去掉 `.` 段，`..` 段向上一层。
4. 结果越出文章库根（`..` 超出顶层）时返回 `null`；否则返回文章库内的相对路径。

`editor-host` 的图片解析复用同一规则（`docs/specs/frontend/editor-host.md` §图片解析）。

- 同一插件同一时间最多一个对话框；上一个未关闭时 `showDialog` 排队等待。因此 `updateDialog` / `closeDialog` 不需要对话框 id，总是作用于本插件当前打开的对话框。
- 命令可用状态采用推送模型：注册时的 `enabled` 缺省为 `true`；插件在依赖状态变化后调用 `CommandHandle.setEnabled`，宿主缓存最近一次推送值并同步提供给命令系统。注册或推送丢失时按注册时的初始值处理。
- `net.fetch` 的错误：无法完成请求时 Promise 以 `SaffronError`（§共享错误）拒绝（`code` 为 `network` / `timeout` / `invalid`）；HTTP 错误状态码不拒绝，由插件判断。代理字段格式与绕过规则见 `docs/specs/core/proxyconfig.md`；插件如需让用户配置代理，按 §设置项 自己声明设置并在调用 `net.fetch` 时传入。
- 长耗时任务（解析、哈希、图片处理）必须分片让出事件循环；阻塞超过 5 秒会被看门狗判定为卡死（`docs/specs/frontend/plugin-host.md` §故障隔离）。

### 拖放

```ts
type DropHandler = (files: { name: string; type: string; data: Uint8Array }[], article: ArticleRef)
  => Promise<string | undefined>;  // 返回要插入的 Markdown；undefined 表示不处理，交给下一个处理者
```

- `mimeTypes` 支持精确类型（`image/png`）与通配（`image/*`）；`type` 为空的文件按 `application/octet-stream` 匹配。
- 宿主在读取文件内容前预检：MIME 不匹配任何已注册处理者的文件不读取；单个文件超过 20 MB 跳过并以通知告知（NF-7），其余文件照常处理。

### 发布目标实现

```ts
interface Account { id: string; label: string }  // id 写入发布记录的 account；label 显示在卡片与 D4

interface PublishTargetImpl {
  listAccounts?(): Promise<Account[]>;            // needsAccount 为 true 时必须实现
  addAccount?(opts?: { windowId?: string }): Promise<Account | null>; // 由插件弹出自己的对话框（如 D5）；调用方传入来源窗口
  publish(req: PublishRequest, progress: (text: string) => void): Promise<PublishResult>;
}

interface PublishRequest {
  article: Article;                               // 发布开始时的磁盘内容（发布前已保存，见下）
  account: Account | null;                        // 由宿主按 accountId 经 listAccounts 解析；找不到时不会调用 publish
  options: Record<string, string>;                // 按 PublishTargetDecl.setup 与 options 的 key
}

type PublishResult =
  | { kind: 'published'; url: string }            // 发布记录由插件调用 ctx.publishHistory.add 写入
  | { kind: 'copied' };                           // copy 模式：插件已写入剪贴板并按需打开编辑页（PB-1）

interface TargetInfo extends PublishTargetDecl { pluginId: string }
interface RunRequest { path: string; accountId: string | null; options: Record<string, string> }
```

`ctx.publish.run` 的完整流程（保存、账号解析、错误）见 `docs/specs/frontend/plugin-host.md` §发布：

- 保存失败或文章处于冲突时发布中止，错误原样返回给调用方。
- `publish` 抛出的错误视为发布失败，`error.message` 作为卡片上的失败原因（PB-3）。
- `progress` 的文字显示在卡片状态行（如「图片 2/5」，`docs/design.md` §C2）。

## 声明式视图

插件界面一律以视图树描述，由核心渲染（`docs/specs/frontend/ui-kit.md` §视图渲染）。节点只表达结构与语义，样式由核心按 `docs/design.md` §设计风格 统一决定。

```ts
type ViewNode =
  | { type: 'stack'; gap?: 5 | 10 | 15 | 20; children: ViewNode[] }
  | { type: 'row'; gap?: 5 | 10 | 15 | 20; justify?: 'start' | 'between' | 'end'; children: ViewNode[] }
  | { type: 'text'; text: string; tone?: 'title' | 'body' | 'muted' | 'accent'; mono?: boolean; truncate?: boolean }
  | { type: 'icon'; name: string }
  | { type: 'status'; state: 'success' | 'progress' | 'failed' | 'attention' | 'idle'; text: string; trailing?: ViewNode }
  | { type: 'button'; id: string; label: string; variant?: 'primary' | 'neutral' | 'text'; small?: boolean; disabled?: boolean; badge?: string; trailingIcon?: string }
  | { type: 'link'; id: string; label: string }
  | { type: 'segmented'; id: string; value: string; options: { value: string; label: string }[] }
  | { type: 'input'; id: string; value: string; label?: string; placeholder?: string; secret?: boolean }
  | { type: 'select'; id: string; value: string; options: { value: string; label: string }[] }
  | { type: 'toggle'; id: string; value: boolean }
  | { type: 'error'; text: string }                                    // 表单错误，强调色（D5）
  | { type: 'card'; id: string; children: ViewNode[]; menu?: { id: string; label: string }[]; selectable?: boolean; selected?: boolean }
  | { type: 'list'; id?: string; sortable?: boolean; items: { key: string; node: ViewNode }[] }
  | { type: 'section'; title: string; children: ViewNode[] }           // 设置页分组
  | { type: 'setting'; label: string; control: ViewNode }              // 设置页的一行
  | { type: 'empty'; text: string };                                   // 空状态，如「暂无记录」

interface ViewAction {
  nodeId: string;
  action: 'click' | 'change' | 'menu' | 'reorder' | 'submit' | 'select';
  value?: unknown;  // change：新值；menu：菜单项 id；reorder：新的 key 顺序；submit：表单中全部 input 的值；select：选中状态或 key
  windowId: string; // 来源窗口；主窗口固定为 'main'
}

interface DialogSpec {
  title: string;
  view: ViewNode;
  buttons: { id: string; label: string; variant?: 'primary' | 'neutral'; closes?: boolean }[]; // closes 缺省 true；false 时点击不关闭，转为对话框视图操作
  defaultButton?: string;    // 默认焦点，如确认型对话框的「取消」
  dismissible?: boolean;     // false 时只能用按钮关闭
  busyButton?: string;       // 点击后显示为忙碌并保持对话框打开
  onBusyClick?: (values: Record<string, unknown>) => void;             // busyButton 点击时调用，values 为表单当前值
}
interface DialogResult { button: string | null; values: Record<string, unknown> } // Esc / 点背景关闭时 button 为 null
```

- 对话框内容视图使用保留 viewId `dialog`；插件可用 `onAction('dialog', cb)` 接收其中按钮、列表与表单操作。点击普通按钮且 `closes` 不为 `false`：对话框关闭，`showDialog` 以 `DialogResult` 解决。`closes: false` 的底部按钮不关闭，核心向 `dialog` 视图回传 `{ nodeId: 'dialog-button:<id>', action: 'click' }`，供「上一步」等向导按钮使用。点击 `busyButton`：对话框保持打开并显示忙碌，`showDialog` 不解决，调用 `onBusyClick`；插件随后用 `updateDialog` 显示进度或错误（如 D5「校验并保存」），用 `closeDialog` 关闭——`closeDialog` 的 `result` 即 `showDialog` 的最终解决值。对话框关闭后开始中的异步校验必须检查代际：若结果返回时对话框已关闭或已重开，不得再保存账号、更新或关闭新对话框。
- 同一 `viewId` 再次 `setView` 时整体替换；核心按 `id` / `key` 保留焦点、输入内容与滚动位置（渲染端的实现见 `docs/specs/frontend/ui-kit.md` §视图渲染）。
- 触发对话框的视图操作来自外置窗口时，插件应把该操作的 `windowId` 传给 `showDialog`；未传递时默认主窗口。`'main'` 是主窗口的保留 id，不是外置窗口；目标外置窗口不存在或已关闭时 `showDialog` 以 `not_found` 拒绝。宿主不猜测异步调用来源（`docs/specs/frontend/plugin-host.md` §视图）。`ctx.publish.addAccount` 的 `windowId` 也会原样传给目标插件，目标插件必须继续传给自己的 `showDialog`。

## 编辑器插件

入口为主线程 ES 模块（同样遵守 §打包约束），导出 `createEditor`：

```ts
export function createEditor(host: EditorHost): EditorInstance;

interface EditorHost {
  container: HTMLElement;                               // 写作区内容区域，最大宽度与居中由核心负责（UI-3）
  markDirty(): void;                                    // 内容或元数据变化
  setMeta(key: string, value: unknown): void;           // 修改 front matter 顶层字段，如 title（ED-4）
  titleCommitted(title: string): void;                  // 用户结束编辑标题（Enter 或失焦）
  resolveImage(ref: string): string;                    // 文章中的图片引用 → 可加载的地址（ED-6），宿主行为见 editor-host Spec
  drop(files: File[]): Promise<string | undefined>;     // 粘贴 / 拖入的文件交给插件处理，返回要插入的 Markdown
}

interface EditorInstance {
  load(doc: { path: string; meta: Record<string, unknown>; body: string }, state?: unknown): void;
  getBody(): string;                                    // 当前正文的 Markdown
  updateMeta(meta: Record<string, unknown>): void;      // 核心更新了 front matter（document:meta-changed）
  insertMarkdown(md: string): void;
  saveState(): unknown;                                 // 撤销历史、选区等，只保存在内存中（ED-5）
  getCursor(): unknown;                                 // 可 JSON 序列化，重启后恢复（WS-1）
  setCursor(cursor: unknown): void;
  focus(): void;
  destroy(): void;
}
```

- `setMeta` 本身会使文章变脏并纳入下一次自动保存；编辑器无需为它额外调用 `markDirty`。`markDirty` 用于正文变化。`insertMarkdown` 与 `drop` 插入成功后由宿主标脏。
- 编辑器插件不得占用核心命令快捷键；它在自身 DOM 中处理编辑器快捷键并调用 `preventDefault`，未处理的按键才交给核心命令分发（`docs/specs/frontend/commands.md` §快捷键）。
- `setMeta` 的值必须可 JSON 序列化；`destroy` 必须幂等并完整清理 DOM 与全局监听。

## 主题插件

- 每个主题一个 CSS 文件，只在 `:root` 上声明变量；变量清单见 `docs/specs/frontend/ui-kit.md` §主题变量，未声明的变量使用 `ui-kit` 内置的浅色 fallback 值。
- 字体以 `@font-face` 声明，`src` 使用相对 CSS 文件的路径或 `/plugins/_shared/`（只限内置插件）。
- 同一时间只加载一个主题的 CSS。

## 测试

- 清单校验：合法清单通过；缺字段、`apiVersion` 不符、id 不合法、命令 id 不带完整插件 id 前缀、局部 id 含 `.` / `/`、`publishTargets` 重复 id、类型与贡献点错位、重复使用保留视图 id `dialog`、非法 `setup` 字段（含非字符串 `placeholder`）、保留 key 或 `setup` / `options` key 冲突被拒绝。
- Worker 运行时：请求 / 响应配对、回调引用的双向调用与释放、插件抛错的序列化与 `SaffronError` 重建、心跳应答；`Uint8Array` 的底层 `ArrayBuffer` 以可转移对象传递，按 `byteOffset` / `byteLength` 重建视图。
- `testdata/plugins/` 中每项能力一个测试插件（PL-2），清单见 `docs/specs/frontend/plugin-host.md` §测试插件。
