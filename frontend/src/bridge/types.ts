import type {
  DialogResult,
  DialogSpec,
  ErrorCode,
  ErrorParams,
  Manifest,
  PublishRecord,
  ViewAction,
  ViewNode,
} from '@saffron/plugin-api';
export type { PublishRecord };
export interface LibraryInfo {
  path: string;
  name: string;
}
export interface WindowInfo {
  windowId: string;
  pluginId: string;
  viewId: string;
}
export interface TreeNode {
  path: string;
  name: string;
  kind: 'dir' | 'article';
  children?: TreeNode[];
}
export interface IndexEntry {
  path: string;
  title: string;
}
export interface Doc {
  path: string;
  meta: Record<string, unknown>;
  metaError?: string;
  body: string;
  hash: string;
  rootEpoch: number;
  writeToken: string;
}
export type MetaOp =
  | { op: 'set'; key: string; value: unknown }
  | { op: 'delete'; key: string };
export interface SaveRequest {
  path: string;
  baseHash: string;
  body?: string;
  meta?: MetaOp[];
  fullMeta?: Record<string, unknown>;
  rootEpoch: number;
  writeToken: string;
  resolve?: 'mine';
}
export interface SaveResult {
  hash: string;
  meta: Record<string, unknown>;
}
export interface PluginInfo {
  id: string;
  manifest: Manifest | null;
  source: 'builtin' | 'user';
  version: string;
  origin: PluginOrigin;
  enabled: boolean;
  removable: boolean;
  locked: boolean;
  error?: string;
}
export interface PluginOrigin {
  kind: 'builtin' | 'folder' | 'official' | 'community' | 'url';
  ref?: string;
}
export interface MarketPackage {
  version: string;
  apiVersion: number;
  minAppVersion: string;
  publishedAt: string;
  size: number;
}
export interface MarketEntry {
  id: string;
  name: string;
  author: string;
  description: string;
  type: 'editor' | 'publish' | 'feature' | 'theme';
  repository: string;
  official: boolean;
  latest: MarketPackage | null;
  installed?: string;
  state: 'none' | 'installed' | 'update' | 'incompatible';
}
export interface MarketCatalog {
  entries: MarketEntry[];
  fetchedAt: string;
  stale: boolean;
}
export interface MarketPreview {
  token: string;
  id: string;
  name: string;
  version: string;
  author: string;
  source: string;
  installed?: string;
}
export interface MarketUpdate {
  id: string;
  from: string;
  to: string;
  notify: boolean;
}
export interface MarketCheckResult {
  updates: MarketUpdate[];
  checkedAt: string;
  skipped: boolean;
}
export interface ProxyConfig {
  mode: 'inherit' | 'direct' | 'custom';
  url?: string;
  noProxy?: string;
}
export interface UpdateSource {
  channel: 'stable' | 'nightly';
  mode: 'default' | 'custom';
  url?: string;
}
export interface NetproxyRequest {
  pluginId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  bodyText?: string;
  bodyBase64?: string;
  multipart?: {
    name: string;
    fileName?: string;
    contentType?: string;
    text?: string;
    base64?: string;
  }[];
  timeoutMs?: number;
  responseType?: 'text' | 'base64';
  proxy?: ProxyConfig;
}
export interface NetproxyResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}
export interface PickFilesOptions {
  title: string;
  exts?: string[];
  multiple?: boolean;
}
export interface PickFilesResult {
  files: { name: string; data: Uint8Array }[];
  skipped: { name: string; reason: 'too_large' | 'unreadable' }[];
}
export interface Notice {
  level: 'info' | 'error';
  title: string;
  detail?: string;
  pluginId?: string;
  actionLabel?: string;
  actionCommand?: string;
}
export interface UpdateProgress {
  written: number;
  total: number;
  rate: number;
}
export interface UpdateStatus {
  supported: boolean;
  reason?: 'development' | 'unsigned-build' | 'linux-package' | string;
  currentVersion: string;
  state:
    | 'unsupported'
    | 'idle'
    | 'checking'
    | 'up-to-date'
    | 'available'
    | 'downloading'
    | 'verifying'
    | 'installing'
    | 'ready'
    | 'error'
    | string;
  version?: string;
  notes?: string;
  progress?: UpdateProgress | null;
  error?: string;
}
export interface EventMap {
  'app:flush': {};
  'app:notice': Notice;
  'app:plugin-window-closed': WindowInfo;
  'workspace:tree-changed': {};
  'workspace:index-changed': {};
  'document:external-change': { path: string; hash: string };
  'document:meta-changed': {
    path: string;
    meta: Record<string, unknown>;
    fromHash: string;
    hash: string;
  };
  'document:moved': { from: string; to: string };
  'document:removed': { path: string };
  'settings:changed': { scope: string; key: string; value: unknown };
  'plugin:changed': { id: string };
  'market:updates': { count: number; notify: string[] };
  'wails:updater:update-available': { version: string; notes?: string };
  'wails:updater:no-update': null;
  'wails:updater:download-progress': UpdateProgress;
  'wails:updater:update-ready': { version: string; notes?: string };
  'wails:updater:error': {
    stage: string;
    message: string;
    provider?: string;
  };
}
export type UiDialogEvent =
  | {
      kind: 'spec';
      pluginId: string;
      windowId: string;
      spec: Omit<DialogSpec, 'onBusyClick'>;
    }
  | {
      kind: 'busy';
      pluginId: string;
      windowId: string;
      values: Record<string, unknown>;
    }
  | {
      kind: 'result';
      pluginId: string;
      windowId: string;
      result: DialogResult;
    };
export interface UiEventMap {
  'view:updated': { pluginId: string; viewId: string; tree: ViewNode };
  'view:request': { pluginId: string; viewId: string };
  'view:action': {
    pluginId: string;
    viewId: string;
    action: ViewAction;
    windowId: string;
  };
  'view:dialog': UiDialogEvent;
}
export interface Backend {
  app: {
    openPluginWindow(p: string, v: string, t: string): Promise<WindowInfo>;
    closePluginWindow(w: string): Promise<void>;
    minimiseMainWindow(): Promise<void>;
    toggleMaximiseMainWindow(): Promise<void>;
    closeMainWindow(): Promise<void>;
    flushDone(): Promise<void>;
    markReady(): Promise<void>;
    consumeNotices(): Promise<Notice[]>;
    updateStatus(): Promise<UpdateStatus>;
    checkUpdate(): Promise<UpdateStatus>;
    downloadUpdate(): Promise<UpdateStatus>;
    restartUpdate(): Promise<void>;
  };
  workspace: {
    open(p: string): Promise<LibraryInfo>;
    current(): Promise<LibraryInfo | null>;
    tree(): Promise<TreeNode>;
    index(): Promise<IndexEntry[]>;
    createArticle(d: string): Promise<string>;
    createDir(p: string, n: string): Promise<string>;
    rename(p: string, n: string, u: boolean): Promise<string>;
    trash(p: string): Promise<void>;
    reveal(p: string): Promise<void>;
    readFile(p: string): Promise<Uint8Array>;
    writeAsset(p: string, n: string, d: Uint8Array): Promise<string>;
  };
  document: {
    open(p: string): Promise<Doc>;
    close(p: string): Promise<void>;
    read(p: string): Promise<Doc>;
    save(r: SaveRequest): Promise<SaveResult>;
  };
  history: {
    list(p: string): Promise<PublishRecord[]>;
    add(p: string, r: PublishRecord): Promise<void>;
  };
  settings: {
    getAll(s: string): Promise<Record<string, unknown>>;
    set(s: string, k: string, v: unknown): Promise<void>;
    reset(s: string, k: string): Promise<void>;
  };
  appstate: {
    get<T>(k: string): Promise<T | null>;
    set(k: string, v: unknown): Promise<void>;
  };
  plugin: {
    list(): Promise<PluginInfo[]>;
    setEnabled(i: string, e: boolean): Promise<void>;
    installFromDir(p: string): Promise<PluginInfo>;
    uninstall(i: string): Promise<void>;
    storageGet<T>(i: string, k: string): Promise<T | null>;
    storageAll(i: string): Promise<Record<string, unknown>>;
    storageSet(i: string, k: string, v: unknown): Promise<void>;
    storageDelete(i: string, k: string): Promise<void>;
  };
  netproxy: { fetch(r: NetproxyRequest): Promise<NetproxyResponse> };
  market: {
    catalog(refresh: boolean): Promise<MarketCatalog>;
    install(id: string): Promise<PluginInfo>;
    update(id: string): Promise<PluginInfo>;
    resolve(url: string): Promise<MarketPreview>;
    installPreview(token: string): Promise<PluginInfo>;
    discardPreview(token: string): Promise<void>;
    readme(id: string): Promise<string>;
    checkUpdates(auto: boolean): Promise<MarketCheckResult>;
    updates(): Promise<MarketUpdate[]>;
  };
  platform: {
    os(): Promise<'darwin' | 'windows' | 'linux'>;
    secretGet(i: string, k: string): Promise<string | null>;
    secretSet(i: string, k: string, v: string): Promise<void>;
    secretDelete(i: string, k: string): Promise<void>;
    writeClipboard(c: { text: string; html?: string }): Promise<void>;
    openExternal(u: string): Promise<void>;
    pickFolder(t: string): Promise<string>;
    pickFiles(o: PickFilesOptions): Promise<PickFilesResult>;
  };
  events: {
    on<K extends keyof EventMap>(n: K, c: (p: EventMap[K]) => void): () => void;
    emit<K extends keyof UiEventMap>(n: K, p: UiEventMap[K]): void;
    onUi<K extends keyof UiEventMap>(
      n: K,
      c: (p: UiEventMap[K]) => void,
    ): () => void;
  };
}
export interface MemorySeed {
  library?: { path: string; files: Record<string, string | Uint8Array> };
  settings?: Record<string, Record<string, unknown>>;
  appState?: Record<string, unknown>;
  plugins?: PluginInfo[];
  market?: {
    catalog?: MarketCatalog;
    updates?: MarketUpdate[];
    readmes?: Record<string, string>;
  };
  os?: 'darwin' | 'windows' | 'linux';
  update?: {
    status?: Partial<UpdateStatus>;
    available?: { version: string; notes?: string } | null;
    error?: string;
  };
}
export interface MemoryControl {
  writeExternal(p: string, c: string): void;
  windowActions(): string[];
  failNextSave(c: ErrorCode, p?: ErrorParams): void;
  failNextMarket(c: ErrorCode, p?: ErrorParams): void;
  setFetchHandler(
    h:
      | ((r: NetproxyRequest) => NetproxyResponse | Promise<NetproxyResponse>)
      | null,
  ): void;
  pickFolder(path: string): void;
  updateActions(): string[];
}
