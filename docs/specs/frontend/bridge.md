# bridge Spec

模块：`frontend/src/bridge/`

## 职责

前端与 Go 之间唯一的通道：封装 Wails 生成的绑定（`frontend/bindings/`）与事件，统一错误格式；提供与真实后端接口一致的内存实现，供 Vitest 与 Playwright 界面测试使用（`docs/develop.md` §测试）。其他前端模块不直接引用 `frontend/bindings/`。

## 接口

```ts
interface Backend {
  app: { openPluginWindow(pluginId: string, viewId: string, title: string): Promise<WindowInfo>;
         closePluginWindow(windowId: string): Promise<void>; flushDone(): Promise<void>; markReady(): Promise<void> };
  workspace: { open(absPath: string): Promise<LibraryInfo>; current(): Promise<LibraryInfo | null>; tree(): Promise<TreeNode>;
               index(): Promise<IndexEntry[]>; createArticle(dir: string): Promise<string>; createDir(parent: string, name: string): Promise<string>;
               rename(path: string, newName: string, uniquify: boolean): Promise<string>; trash(path: string): Promise<void>;
               reveal(path: string): Promise<void>; readFile(path: string): Promise<Uint8Array>;
               writeAsset(articlePath: string, fileName: string, data: Uint8Array): Promise<string> };
  document: { open(path: string): Promise<Doc>; close(path: string): Promise<void>; read(path: string): Promise<Doc>;
              save(req: SaveRequest): Promise<{ hash: string }> };
  history: { list(path: string): Promise<PublishRecord[]>; add(path: string, r: PublishRecord): Promise<void> };
  settings: { getAll(scope: string): Promise<Record<string, unknown>>; set(scope: string, key: string, value: unknown): Promise<void>;
              reset(scope: string, key: string): Promise<void> };
  appstate: { get<T>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<void> };
  plugin: { list(): Promise<PluginInfo[]>; setEnabled(id: string, enabled: boolean): Promise<void>;
            installFromDir(absDir: string): Promise<PluginInfo>; uninstall(id: string): Promise<void>;
            storageGet<T>(pluginId: string, key: string): Promise<T | null>; storageAll(pluginId: string): Promise<Record<string, unknown>>;
            storageSet(pluginId: string, key: string, value: unknown): Promise<void>; storageDelete(pluginId: string, key: string): Promise<void> };
  netproxy: { fetch(req: FetchRequest): Promise<FetchResponse> };
  platform: { os(): Promise<'darwin' | 'windows' | 'linux'>; secretGet(pluginId: string, key: string): Promise<string | null>; // 由 Go 的 SecretValue{value,found} 转换，found 为 false 时返回 null
              secretSet(pluginId: string, key: string, value: string): Promise<void>; secretDelete(pluginId: string, key: string): Promise<void>;
              writeClipboard(c: { text: string; html?: string }): Promise<void>; openExternal(url: string): Promise<void>;
              pickFolder(title: string): Promise<string>; pickFiles(o: PickFilesOptions): Promise<{ name: string; data: Uint8Array }[]> };
  events: {
    on<K extends keyof EventMap>(name: K, cb: (payload: EventMap[K]) => void): () => void;
    emit<K extends keyof UiEventMap>(name: K, payload: UiEventMap[K]): void;   // 前端之间（跨窗口）的事件
    onUi<K extends keyof UiEventMap>(name: K, cb: (payload: UiEventMap[K]) => void): () => void;
  };
}

class SaffronError extends Error { code: ErrorCode; detail?: string }

export function createWailsBackend(): Backend;
export function createMemoryBackend(seed?: MemorySeed): Backend & { control: MemoryControl };
export const backend: Backend;   // 运行时选用的实现
```

- 各类型与 Go 侧一一对应，字段定义见对应的 Go 模块 Spec；`EventMap` 汇总各 Go 模块 Spec 中「事件」小节定义的事件。
- `UiEventMap` 为前端之间的事件，定义见 `docs/specs/frontend/plugin-host.md` §视图。
- 二进制数据（`Uint8Array`）在绑定中以 base64 传输，由 `bridge` 编解码。

## 行为

### 错误

- 错误（`docs/specs/core/apperr.md` §传递到前端的形式）：rejected `RuntimeError` 的 `cause` 为序列化后的 Go 错误对象时，取其中的 `{code, message, detail}`；否则尝试把 `message` 按 JSON 解析（`apperr.Error()` 本身是 JSON）；都失败时视为 `internal`，`detail` 为原始 `message`。包装成 `SaffronError` 后，前端只按 `code` 判断，提示文字取自 `i18n`（`docs/specs/frontend/i18n.md` §错误提示）。
- 选用实现：`import.meta.env.VITE_BACKEND === 'memory'` 时使用内存实现，否则使用 Wails 实现。
- 内存实现：
  - 用内存文件树模拟文章库，行为（路径校验、重名、冲突、front matter 合成）与 Go Spec 一致；front matter 合成只需覆盖测试语料用到的情况。
  - `control` 用于测试：`writeExternal(path, content)` 模拟外部修改并发出事件、`failNextSave(code)` 注入保存失败、`setFetchHandler(fn)` 模拟网络。
  - 内存实现与 Go 实现的一致性由同一组契约测试保证：端到端测试（SP-2 通过后）对两者运行相同的用例。

## 测试

- 错误解析：合法 JSON、非 JSON、缺字段。
- base64 编解码往返。
- 内存实现：保存、外部修改冲突、重命名重名的结果与 Go Spec 的测试用例一致。
