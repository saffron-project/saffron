# bridge Spec

模块：`frontend/src/bridge/`

## 职责

前端与 Go 之间唯一的通道：封装 Wails 生成的绑定（`frontend/bindings/`）与事件，统一错误格式；提供与真实后端接口一致的内存实现，供 Vitest 与 Playwright 界面测试使用（`docs/develop.md` §测试）。其他前端模块不直接引用 `frontend/bindings/`。

## 接口

```ts
interface Backend {
  app: { openPluginWindow(pluginId: string, viewId: string, title: string): Promise<WindowInfo>;
         closePluginWindow(windowId: string): Promise<void>; minimiseMainWindow(): Promise<void>;
         toggleMaximiseMainWindow(): Promise<void>; closeMainWindow(): Promise<void>; flushDone(): Promise<void>; markReady(): Promise<void>;
         consumeNotices(): Promise<{ level: 'info' | 'error'; title: string; detail?: string }[]>;
         updateStatus(): Promise<UpdateStatus>; checkUpdate(): Promise<UpdateStatus>;
         downloadUpdate(): Promise<UpdateStatus>; restartUpdate(): Promise<void> };
  workspace: { open(absPath: string): Promise<LibraryInfo>; current(): Promise<LibraryInfo | null>; tree(): Promise<TreeNode>;
               index(): Promise<IndexEntry[]>; createArticle(dir: string): Promise<string>; createDir(parent: string, name: string): Promise<string>;
               rename(path: string, newName: string, uniquify: boolean): Promise<string>; trash(path: string): Promise<void>;
               reveal(path: string): Promise<void>; readFile(path: string): Promise<Uint8Array>;
               writeAsset(articlePath: string, fileName: string, data: Uint8Array): Promise<string> };
  document: { open(path: string): Promise<Doc>; close(path: string): Promise<void>; read(path: string): Promise<Doc>;
              save(req: SaveRequest): Promise<SaveResult> };
  history: { list(path: string): Promise<PublishRecord[]>; add(path: string, r: PublishRecord): Promise<void> };
  settings: { getAll(scope: string): Promise<Record<string, unknown>>; set(scope: string, key: string, value: unknown): Promise<void>;
              reset(scope: string, key: string): Promise<void> };
  appstate: { get<T>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<void> };
  plugin: { list(): Promise<PluginInfo[]>; setEnabled(id: string, enabled: boolean): Promise<void>;
            installFromDir(absDir: string): Promise<PluginInfo>; uninstall(id: string): Promise<void>;
            storageGet<T>(pluginId: string, key: string): Promise<T | null>; storageAll(pluginId: string): Promise<Record<string, unknown>>;
            storageSet(pluginId: string, key: string, value: unknown): Promise<void>; storageDelete(pluginId: string, key: string): Promise<void> };
  netproxy: { fetch(req: NetproxyRequest): Promise<NetproxyResponse> };
  market: { catalog(refresh: boolean): Promise<MarketCatalog>; install(id: string): Promise<PluginInfo>; update(id: string): Promise<PluginInfo>;
            resolve(url: string): Promise<MarketPreview>; installPreview(token: string): Promise<PluginInfo>; discardPreview(token: string): Promise<void>;
            readme(id: string): Promise<string>; checkUpdates(auto: boolean): Promise<MarketCheckResult>; updates(): Promise<MarketUpdate[]> };
  platform: { os(): Promise<'darwin' | 'windows' | 'linux'>; secretGet(pluginId: string, key: string): Promise<string | null>; // 由 Go 的 SecretValue{value,found} 转换，found 为 false 时返回 null
              secretSet(pluginId: string, key: string, value: string): Promise<void>; secretDelete(pluginId: string, key: string): Promise<void>;
              writeClipboard(c: { text: string; html?: string }): Promise<void>; openExternal(url: string): Promise<void>;
              pickFolder(title: string): Promise<string>; pickFiles(o: PickFilesOptions): Promise<PickFilesResult> };
  events: {
    on<K extends keyof EventMap>(name: K, cb: (payload: EventMap[K]) => void): () => void;
    emit<K extends keyof UiEventMap>(name: K, payload: UiEventMap[K]): void;   // 前端之间（跨窗口）的事件
    onUi<K extends keyof UiEventMap>(name: K, cb: (payload: UiEventMap[K]) => void): () => void;
  };
}

export function createWailsBackend(): Backend;
export function createMemoryBackend(seed?: MemorySeed): Backend & { control: MemoryControl };
export const backend: Backend;   // 运行时选用的实现
```

## 类型归属与对应

`ErrorCode` 与 `SaffronError` 的 TypeScript 唯一定义在 `@saffron/plugin-api`（`docs/specs/packages/plugin-api.md` §共享错误）；`bridge` import 并使用它们，不在本模块重复定义。Go 错误码的权威清单仍是 `docs/specs/core/apperr.md` §错误码。

其余跨端类型按 Go 模块 Spec 的字段定义生成或声明为 TypeScript 类型；为了避免同名歧义，`bridge` 使用下列导出名称：

| `bridge` 导出名 | 权威定义 | 说明 |
| --- | --- | --- |
| `WindowInfo` | `docs/specs/core/app.md` 的 `WindowInfo` | 同字段 |
| `LibraryInfo` | `docs/specs/core/workspace.md` 的 `LibraryInfo` | 同字段 |
| `TreeNode` | `docs/specs/core/workspace.md` 的 `Node` | `TreeNode` 是别名，避免与 DOM `Node` 混淆 |
| `IndexEntry` | `docs/specs/core/workspace.md` 的 `IndexEntry` | 同字段 |
| `Doc` | `docs/specs/core/document.md` 的 `Doc` | 同字段 |
| `SaveRequest` | `docs/specs/core/document.md` 的 `SaveRequest` | 同字段 |
| `PublishRecord` | `docs/specs/packages/plugin-api.md` 的 `PublishRecord` | TypeScript 侧共用同一类型；字段对应 `docs/specs/core/history.md` 的 `Record` |
| `PluginInfo` | `docs/specs/core/plugin.md` 的 `Info` | `PluginInfo` 是别名；合法 JSON 的 `manifest` 在前端解析为对象，非法时为 `null` |
| `NetproxyRequest` | `docs/specs/core/netproxy.md` 的 `Request` | 与插件 API 的 `FetchInit` 区分 |
| `UpdateSource` | `docs/specs/core/settings.md` §更新源 | `update.source` 设置值的 TypeScript 形状 |
| `MarketCatalog` / `MarketEntry` / `MarketPreview` / `MarketUpdate` / `MarketCheckResult` | `docs/specs/core/market.md` 的 `Catalog` / `Entry` / `Preview` / `Update` / `CheckResult` | 同字段；`Entry.latest` 为 `Package \| null` |
| `NetproxyResponse` | `docs/specs/core/netproxy.md` 的 `Response` | 与插件 API 的 `FetchResponse` 区分 |
| `PickFilesOptions` / `PickFilesResult` | `docs/specs/core/platform.md` 的同名类型 | 同字段 |

`PluginInfo` 的 TypeScript 形状：

```ts
interface PluginInfo {
  id: string;                       // 清单无效时也有稳定 id，见 core plugin Spec
  manifest: Manifest | null;        // 合法 JSON 解析为对象；Manifest 定义见 @saffron/plugin-api
  source: 'builtin' | 'user';
  version: string;                  // 内置插件为应用版本号（MK-1）
  origin: { kind: 'builtin' | 'folder' | 'official' | 'community' | 'url'; ref?: string };
  enabled: boolean;
  removable: boolean;
  locked: boolean;
  error?: string;
}
```

`UpdateStatus` 对应 `docs/specs/core/app.md` 的同名类型；`UpdateProgress` 对应其 `UpdateProgress`。updater 生命周期事件使用 Wails 原始事件名，载荷只声明前端需要的字段：

```ts
interface EventMap {
  // ...
  'wails:updater:update-available': { version: string; notes?: string };
  'wails:updater:no-update': null;
  'wails:updater:download-progress': { written: number; total: number; rate: number };
  'wails:updater:update-ready': { version: string; notes?: string };
  'wails:updater:error': { stage: string; message: string; provider?: string };
}
```

`EventMap` 由 `bridge` 定义并导出，键与载荷对应各 Go 模块 Spec 的「事件」小节：

```ts
interface EventMap {
  'app:flush': {};
  'app:notice': { level: 'info' | 'error'; title: string; detail?: string };
  'app:plugin-window-closed': WindowInfo;
  'workspace:tree-changed': {};
  'workspace:index-changed': {};
  'document:external-change': { path: string; hash: string };
  'document:meta-changed': { path: string; meta: Record<string, unknown>; fromHash: string; hash: string };
  'document:moved': { from: string; to: string };
  'document:removed': { path: string };
  'settings:changed': { scope: string; key: string; value: unknown };
  'plugin:changed': { id: string };
  'market:updates': { count: number; notify: string[] };
}
```

`UiEventMap` 也由 `bridge` 定义并导出；事件行为由 `docs/specs/frontend/plugin-host.md` §视图 规定。`UiDialogEvent` 中不使用函数字段，因为跨窗口事件必须可序列化：

```ts
type SerializableDialogSpec = Omit<DialogSpec, 'onBusyClick'>;

type UiDialogEvent =
  | { kind: 'spec'; pluginId: string; windowId: string; spec: SerializableDialogSpec }    // 宿主 → 渲染窗口
  | { kind: 'busy'; pluginId: string; windowId: string; values: Record<string, unknown> } // 渲染窗口 → 宿主
  | { kind: 'result'; pluginId: string; windowId: string; result: DialogResult };         // 双向：用户关闭，或宿主按要求关闭

interface SaveResult { hash: string; meta: Record<string, unknown> }
type MetaOp = { op: 'set'; key: string; value: unknown } | { op: 'delete'; key: string };

interface UiEventMap {
  'view:updated': { pluginId: string; viewId: string; tree: ViewNode };
  'view:request': { pluginId: string; viewId: string };
  'view:action': { pluginId: string; viewId: string; action: ViewAction; windowId: string };
  'view:dialog': UiDialogEvent;
}
```

内存实现的种子与控制接口：

```ts
interface MemorySeed {
  library?: { path: string; files: Record<string, string | Uint8Array> }; // files 的键为文章库内相对路径；提供时表示已打开该文章库
  settings?: Record<string, Record<string, unknown>>;                     // scope → key → value
  appState?: Record<string, unknown>;
  plugins?: PluginInfo[];                                                 // 缺省为空列表，由测试显式提供所需插件
  market?: { catalog?: MarketCatalog; updates?: MarketUpdate[]; readmes?: Record<string, string> }; // readmes：插件 id → README 原文         // 缺省为空索引；install / update 把对应条目加入 plugins 并发出 plugin:changed
  os?: 'darwin' | 'windows' | 'linux';                                    // 缺省为 darwin
}

interface MemoryControl {
  writeExternal(path: string, content: string): void;                     // 模拟外部修改并发出事件
  windowActions(): string[];                                              // 按调用顺序返回主窗口操作：minimise / toggle-maximise / close
  failNextSave(code: ErrorCode, params?: ErrorParams): void;               // 下一次 save 以该错误失败，只生效一次
  failNextMarket(code: ErrorCode, params?: ErrorParams): void;             // 下一次 market 调用以该错误失败，只生效一次（E2-ERR、E4-ERR、D8）
  setFetchHandler(handler: ((req: NetproxyRequest) => NetproxyResponse | Promise<NetproxyResponse>) | null): void;
}
```

## 行为

### 错误

- 错误（`docs/specs/core/apperr.md` §传递到前端的形式）：rejected `RuntimeError` 的 `cause` 为序列化后的 Go 错误对象时，取其中的 `{code, message, detail, params}`；否则尝试把 `message` 按 JSON 解析（`apperr.Error()` 本身是 JSON）；都失败时视为 `internal`，`detail` 为原始 `message`。`params` 只保留字符串、数字、布尔值；其他值丢弃。包装成 `SaffronError` 后，前端只按 `code` 与 `params` 判断，提示文字取自 `i18n`（`docs/specs/frontend/i18n.md` §错误提示）。
- 选用实现：`import.meta.env.VITE_BACKEND === 'memory'` 时使用内存实现，否则使用 Wails 实现。
- 内存实现：
  - 用内存文件树模拟文章库，行为（路径校验、重名、冲突、front matter 合成）与 Go Spec 一致；front matter 合成只需覆盖测试语料用到的情况。
  - `control` 用于测试：`writeExternal(path, content)` 模拟外部修改并发出事件、`failNextSave(code)` 注入保存失败、`setFetchHandler(fn)` 模拟网络；handler 为 `null` 或缺省时网络请求以 `network` 错误拒绝。
  - 内存实现与 Go 实现的一致性由同一组契约测试保证：端到端测试（SP-2 已验证）对两者运行相同的用例。

## 测试

- 错误解析：合法 JSON、非 JSON、缺字段。
- base64 编解码往返。
- 内存实现：保存、外部修改冲突、重命名重名的结果与 Go Spec 的测试用例一致。
- `PluginInfo.manifest` 的合法 / 非法 JSON 转换；`NetproxyRequest` 与插件 API 的 `FetchInit` 不混用。


## 内存实现

- 内存实现必须把 updater 初始状态设为已支持、当前版本 `1.2.3`、`idle`；`MemorySeed.update` 可覆盖 `UpdateStatus` 与 `checkResult`，供界面测试模拟发现新版本、下载进度、错误与 Linux 包安装形态。
- `checkUpdate`、`downloadUpdate` 必须发出与真实后端相同的 Wails updater 事件；`restartUpdate` 只记录动作，不退出页面。`control.updateActions()` 按顺序返回 `check`、`download`、`restart`，供测试断言。
