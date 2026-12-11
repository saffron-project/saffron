export type ErrorCode =
  | 'invalid'
  | 'not_found'
  | 'already_exists'
  | 'outside_library'
  | 'conflict'
  | 'io'
  | 'network'
  | 'timeout'
  | 'unsupported'
  | 'locked'
  | 'internal';
export type ErrorParams = Record<string, string | number | boolean>;
export class SaffronError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly detail?: string,
    readonly params?: ErrorParams,
  ) {
    super(message);
    this.name = 'SaffronError';
  }
}
export interface Manifest {
  id: string; // 小写，点分，如 "saffron.wordpress"；正则 ^[a-z0-9]+(\.[a-z0-9-]+)+$
  name: string; // 显示名称，如 "WordPress"
  version: string; // semver
  apiVersion: 1; // 本 Spec 的版本；不匹配的插件不能启用
  type: 'editor' | 'publish' | 'feature' | 'theme';
  main?: string; // 入口文件，相对插件目录；editor / publish / feature 必填，theme 不得提供
  contributes?: Contributes;
}

export interface Contributes {
  commands?: { id: string; title: string; keybinding?: string }[]; // id 必须以完整插件 id 开头，如 "saffron.wordpress.addAccount"
  settings?: SettingDecl[];
  settingsPage?: { view: string; keywords?: string[] }; // 插件自己的设置页视图（E3）；view 为视图 id
  panels?: { id: string; title: string; icon: string; window?: boolean }[]; // 每个面板在侧边栏有一个图标；window 为 true 时可移到外置窗口
  statusItems?: { id: string; align: 'left' | 'right' }[];
  publishTargets?: PublishTargetDecl[];
  editor?: { name: string }; // type 为 editor 时必填；一个插件一个编辑器
  themes?: { id: string; name: string; kind: 'light' | 'dark'; css: string }[]; // type 为 theme 时必填
}

export type SettingDecl =
  | { key: string; title: string; type: 'boolean'; default: boolean }
  | {
      key: string;
      title: string;
      type: 'string';
      default: string;
      placeholder?: string;
    }
  | {
      key: string;
      title: string;
      type: 'number';
      default: number;
      min?: number;
      max?: number;
    }
  | {
      key: string;
      title: string;
      type: 'enum';
      default: string;
      options: { value: string; label: string }[];
    };

export interface PublishSetupField {
  key: string;
  title: string;
  type: 'string';
  default: string;
  placeholder?: string;
} // 添加卡片时收集的字符串配置，随卡片保存并传入 PublishRequest.options

export interface PublishTargetDecl {
  id: string; // 写入发布记录的 platform 字段；如 "wordpress"
  name: string; // 卡片与 D4 中显示的平台名
  mode: 'api' | 'copy'; // PB-1；copy 由用户粘贴发布（PB-1）
  needsAccount: boolean; // false 时 D4 跳过选账号（PB-2）
  setup?: PublishSetupField[]; // 添加卡片时填写的目标配置
  options?: {
    key: string;
    choices: { value: string; label: string }[];
    default: string;
  }[]; // 卡片上的发布选项，如 WP-4 的草稿 / 公开
}

export interface Disposable {
  dispose(): void;
}
export interface CommandHandle extends Disposable {
  setEnabled(enabled: boolean): void; // 插件主动推送可用状态；宿主缓存供命令系统同步读取
}

export interface PluginContext {
  readonly pluginId: string;

  commands: {
    register(
      id: string,
      def: { run(): unknown | Promise<unknown>; enabled?: boolean },
    ): CommandHandle;
  };

  settings: {
    get<T>(key: string): T; // 同步，读取激活时下发并随变更更新的快照，已补默认值
    onDidChange(cb: (key: string, value: unknown) => void): Disposable;
  };

  storage: {
    // 本插件的键值存储，值须可 JSON 序列化；顶层 null 不允许
    get<T>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };

  secrets: {
    // 系统钥匙串，只能访问本插件的条目
    get(key: string): Promise<string | undefined>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };

  workspace: {
    current(): Promise<ArticleRef | null>; // 写作区当前文章
    onDidChangeCurrent(cb: (a: ArticleRef | null) => void): Disposable;
    getCurrentContent(): Promise<Article | null>; // 含未保存的改动
    onDidChangeContent(cb: (a: Article) => void): Disposable; // 当前文章内容变化，合并 300 ms 内的变化
    onDidChangeMeta(cb: (path: string) => void): Disposable; // 任意文章的 front matter 被核心更新（如追加发布记录）
    readFile(path: string): Promise<Uint8Array>; // 文章库内的文件
    resolve(articlePath: string, ref: string): string | null; // 文章中的相对引用 → 文章库路径；URL 或越界返回 null
    writeAsset(
      articlePath: string,
      fileName: string,
      data: Uint8Array,
    ): Promise<string>; // 返回相对文章的引用
    pickFiles(opts: {
      title: string;
      exts?: string[];
      multiple?: boolean;
    }): Promise<PickFilesResult>;
  };

  publishHistory: {
    // PH-3：只读与追加
    list(path: string): Promise<PublishRecord[]>; // 按时间倒序
    add(path: string, record: PublishRecord): Promise<void>;
  };

  publish: {
    registerTarget(id: string, impl: PublishTargetImpl): Disposable; // id 须在本插件清单的 publishTargets 中
    list(): Promise<TargetInfo[]>; // 所有已启用插件的发布目标
    onDidChangeTargets(cb: () => void): Disposable;
    notifyAccountsChanged(targetId: string): void; // 目标插件在账号增删或失效后调用；fire-and-forget
    listAccounts(targetId: string): Promise<Account[]>;
    addAccount(
      targetId: string,
      opts?: { windowId?: string },
    ): Promise<Account | null>; // 用户取消返回 null；windowId 缺省为 'main'
    run(
      targetId: string,
      req: RunRequest,
      onProgress?: (text: string) => void,
    ): Promise<PublishResult>;
  };

  net: {
    fetch(url: string, init?: FetchInit): Promise<FetchResponse>; // 经 Go netproxy，无 CORS 限制
  };

  clipboard: {
    write(c: { text: string; html?: string }): Promise<void>;
  };

  shell: {
    openExternal(url: string): Promise<void>; // http / https / mailto
  };

  ui: {
    setView(viewId: string, tree: ViewNode): void; // viewId 为面板 id、settingsPage.view 或对话框内的视图
    onAction(viewId: string, cb: (a: ViewAction) => void): Disposable;
    openWindow(panelId: string): Promise<void>; // 把面板移到外置窗口（UI-6）
    closeWindow(panelId: string): Promise<void>; // 关闭外置窗口并回到插件区
    onDidCloseWindow(cb: (panelId: string) => void): Disposable;
    setStatus(
      itemId: string,
      item: { text: string; command?: string } | null,
    ): void; // null 清除；command 为已注册的命令 id，点击时执行
    showDialog(
      d: DialogSpec,
      opts?: { windowId?: string },
    ): Promise<DialogResult>; // windowId 缺省为 'main'
    updateDialog(view: ViewNode): void; // 更新本插件当前对话框的视图
    closeDialog(result: DialogResult): void; // 关闭本插件当前对话框
    notify(n: {
      level: 'info' | 'error';
      title: string;
      detail?: string;
    }): void;
    openSettings(pluginId?: string): Promise<void>; // 打开设置页并定位到该插件（默认本插件）
  };

  editor: {
    insertMarkdown(md: string): Promise<void>; // 在当前文章的光标处插入
    registerDropHandler(
      opts: { mimeTypes: string[] },
      handler: DropHandler,
    ): Disposable; // 粘贴与拖入
  };
}

export interface PickFilesResult {
  files: { name: string; data: Uint8Array }[];
  skipped: { name: string; reason: 'too_large' | 'unreadable' }[]; // 用户取消时两者均为空数组
}

export interface ArticleRef {
  path: string;
  title: string;
}
export interface Article {
  path: string;
  title: string;
  meta: Record<string, unknown>;
  body: string;
}
// title 取非空的 meta.title，缺失或为空时为文件名（不含 .md）

export interface PublishRecord {
  platform: string;
  account: string;
  at?: string;
  url: string;
  id?: string;
  status?: string;
}
// 字段含义见 docs/specs/core/history.md §记录格式

export interface ProxyConfig {
  mode: 'inherit' | 'direct' | 'custom';
  url?: string;
  noProxy?: string;
}

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?:
    | string
    | Uint8Array
    | {
        multipart: {
          name: string;
          fileName?: string;
          contentType?: string;
          data: string | Uint8Array;
        }[];
      };
  timeoutMs?: number;
  responseType?: 'text' | 'json' | 'bytes';
  proxy?: ProxyConfig;
}
export interface FetchResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
} // text 为 string，bytes 为 Uint8Array，json 为解析后的 JSON 值；调用方按请求的 responseType 收窄

export type DropHandler = (
  files: { name: string; type: string; data: Uint8Array }[],
  article: ArticleRef,
) => Promise<string | undefined>; // 返回要插入的 Markdown；undefined 表示不处理，交给下一个处理者

export interface Account {
  id: string;
  label: string;
} // id 写入发布记录的 account；label 显示在卡片与 D4

export interface PublishTargetImpl {
  listAccounts?(): Promise<Account[]>; // needsAccount 为 true 时必须实现
  addAccount?(opts?: { windowId?: string }): Promise<Account | null>; // 由插件弹出自己的对话框（如 D5）；调用方传入来源窗口
  publish(
    req: PublishRequest,
    progress: (text: string) => void,
  ): Promise<PublishResult>;
}

export interface PublishRequest {
  article: Article; // 发布开始时的磁盘内容（发布前已保存，见下）
  account: Account | null; // 由宿主按 accountId 经 listAccounts 解析；找不到时不会调用 publish
  options: Record<string, string>; // 按 PublishTargetDecl.setup 与 options 的 key
}

export type PublishResult =
  | { kind: 'published'; url: string } // 发布记录由插件调用 ctx.publishHistory.add 写入
  | { kind: 'copied' }; // copy 模式：插件已写入剪贴板并按需打开编辑页（PB-1）

export interface TargetInfo extends PublishTargetDecl {
  pluginId: string;
}
export interface RunRequest {
  path: string;
  accountId: string | null;
  options: Record<string, string>;
}

export type ViewNode =
  | { type: 'stack'; gap?: 5 | 10 | 15 | 20; children: ViewNode[] }
  | {
      type: 'row';
      gap?: 5 | 10 | 15 | 20;
      justify?: 'start' | 'between' | 'end';
      children: ViewNode[];
    }
  | {
      type: 'text';
      text: string;
      tone?: 'title' | 'body' | 'muted' | 'accent';
      mono?: boolean;
      truncate?: boolean;
    }
  | { type: 'icon'; name: string }
  | {
      type: 'status';
      state: 'success' | 'progress' | 'failed' | 'attention' | 'idle';
      text: string;
      trailing?: ViewNode;
    }
  | {
      type: 'button';
      id: string;
      label: string;
      variant?: 'primary' | 'neutral' | 'text';
      small?: boolean;
      disabled?: boolean;
      badge?: string;
      trailingIcon?: string;
    }
  | { type: 'link'; id: string; label: string }
  | {
      type: 'segmented';
      id: string;
      value: string;
      options: { value: string; label: string }[];
    }
  | {
      type: 'input';
      id: string;
      value: string;
      label?: string;
      placeholder?: string;
      secret?: boolean;
    }
  | {
      type: 'select';
      id: string;
      value: string;
      options: { value: string; label: string }[];
    }
  | { type: 'toggle'; id: string; value: boolean }
  | { type: 'error'; text: string } // 表单错误，强调色（D5）
  | {
      type: 'card';
      id: string;
      children: ViewNode[];
      menu?: { id: string; label: string }[];
      selectable?: boolean;
      selected?: boolean;
    }
  | {
      type: 'list';
      id?: string;
      sortable?: boolean;
      items: { key: string; node: ViewNode }[];
    }
  | { type: 'section'; title: string; children: ViewNode[] } // 设置页分组
  | { type: 'setting'; label: string; control: ViewNode } // 设置页的一行
  | { type: 'empty'; text: string }; // 空状态，如「暂无记录」

export interface ViewAction {
  nodeId: string;
  action: 'click' | 'change' | 'menu' | 'reorder' | 'submit' | 'select';
  value?: unknown; // change：新值；menu：菜单项 id；reorder：新的 key 顺序；submit：表单中全部 input 的值；select：选中状态或 key
  windowId: string; // 来源窗口；主窗口固定为 'main'
}

export interface DialogSpec {
  title: string;
  view: ViewNode;
  buttons: {
    id: string;
    label: string;
    variant?: 'primary' | 'neutral';
    closes?: boolean;
  }[]; // closes 缺省 true；false 时点击不关闭，转为对话框视图操作
  defaultButton?: string; // 默认焦点，如确认型对话框的「取消」
  dismissible?: boolean; // false 时只能用按钮关闭
  busyButton?: string; // 点击后显示为忙碌并保持对话框打开
  onBusyClick?: (values: Record<string, unknown>) => void; // busyButton 点击时调用，values 为表单当前值
}
export interface DialogResult {
  button: string | null;
  values: Record<string, unknown>;
} // Esc / 点背景关闭时 button 为 null

export interface EditorHost {
  container: HTMLElement; // 写作区内容区域，最大宽度与居中由核心负责（UI-3）
  markDirty(): void; // 内容或元数据变化
  setMeta(key: string, value: unknown): void; // 修改 front matter 顶层字段，如 title（ED-4）
  titleCommitted(title: string): void; // 用户结束编辑标题（Enter 或失焦）
  resolveImage(ref: string): string; // 文章中的图片引用 → 可加载的地址（ED-6），宿主行为见 editor-host Spec
  drop(files: File[]): Promise<string | undefined>; // 粘贴 / 拖入的文件交给插件处理，返回要插入的 Markdown
}

export interface EditorInstance {
  load(
    doc: { path: string; meta: Record<string, unknown>; body: string },
    state?: unknown,
  ): void;
  getBody(): string; // 当前正文的 Markdown
  updateMeta(meta: Record<string, unknown>): void; // 核心更新了 front matter（document:meta-changed）
  insertMarkdown(md: string): void;
  saveState(): unknown; // 撤销历史、选区等，只保存在内存中（ED-5）
  getCursor(): unknown; // 可 JSON 序列化，重启后恢复（WS-1）
  setCursor(cursor: unknown): void;
  focus(): void;
  destroy(): void;
}

export interface PluginDefinition {
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}
