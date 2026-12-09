import type {
  DialogResult,
  DialogSpec,
  SettingDecl,
  ViewAction,
  ViewNode,
} from '@saffron/plugin-api';
import { tick } from 'svelte';
import { get, writable } from 'svelte/store';
import {
  backend,
  type LibraryInfo,
  type MarketUpdate,
  type Notice,
  normalizeError,
  type PluginInfo,
  type PublishRecord,
  type TreeNode,
  type UpdateStatus,
} from '../bridge';
import * as commands from '../commands';
import { editorHost } from '../editor-host';
import { errorText, t } from '../i18n';
import { openMenu } from '../ui-kit/menu';
export interface Panel {
  id: string;
  pluginId: string;
  title: string;
  icon: string;
  window: boolean;
  onOpenWindow?(): void;
}
export interface View {
  tree: ViewNode;
  onAction: (a: ViewAction) => void;
}
export interface SettingsPage {
  pluginId: string;
  name: string;
  decls: SettingDecl[];
  viewId?: string;
  keywords: string[];
}
export interface LayoutState {
  articleList: { open: boolean; width: number };
  pluginArea: { width: number };
  panels: { id: string; open: boolean; height: number }[];
  sidebarOrder: string[];
}
const defaults: LayoutState = {
  articleList: { open: true, width: 260 },
  pluginArea: { width: 340 },
  panels: [],
  sidebarOrder: [],
};
export const state = writable({
  library: null as LibraryInfo | null,
  tree: null as TreeNode | null,
  plugins: [] as PluginInfo[],
  settings: {} as Record<string, unknown>,
  layout: structuredClone(defaults),
  focus: false,
  settingsPage: null as string | null,
  selected: '',
  selectionKind: 'article' as string,
  rename: null as { path: string; name: string } | null,
  history: [] as PublishRecord[],
  updates: [] as MarketUpdate[],
  os: 'darwin',
  article: null as { path: string; title: string } | null,
  update: null as UpdateStatus | null,
});
export const panels = writable<Panel[]>([]),
  views = writable<Record<string, View>>({}),
  statusItems = writable<
    {
      id: string;
      pluginId: string;
      align: 'left' | 'right';
      text: string;
      command?: string;
    }[]
  >([]),
  settingsPages = writable<SettingsPage[]>([]),
  targets = writable<Record<string, string>>({}),
  notices = writable<(Notice & { id: number })[]>([]);
export interface ActiveDialog {
  spec: DialogSpec;
  source: { pluginId?: string; windowId?: string };
  onClose: (r: DialogResult) => void;
  onAction: (a: ViewAction) => void;
}
export const dialog = writable<ActiveDialog | null>(null);
export const marketDetailTitle = writable('');
const queue: ActiveDialog[] = [];
let noticeId = 0,
  layoutTimer: ReturnType<typeof setTimeout>,
  themeTransitionSeq = 0,
  pendingThemeLink: HTMLLinkElement | null = null,
  pendingThemeTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(n: Notice) {
  const id = ++noticeId;
  notices.update((ns) => [...ns, { ...n, id }]);
  if (n.level === 'info')
    setTimeout(
      () => notices.update((ns) => ns.filter((x) => x.id !== id)),
      5000,
    );
}
export function report(e: unknown) {
  const err = normalizeError(e);
  notify({
    level: 'error',
    title: errorText(err.code, err.params),
    detail: err.detail || err.message,
  });
}
export function reportMarket(e: unknown) {
  const err = normalizeError(e);
  notify({
    level: 'error',
    title: errorText(err.code, { ...err.params, context: 'market' }),
    detail: err.detail || err.message,
  });
}
export async function refreshUpdates() {
  try {
    const updates = await backend.market.updates();
    mutate((s) => {
      s.updates = updates;
    });
  } catch {
    // updates are best-effort; failures surface on manual checks
  }
}
export function mutate(
  fn: (
    s: typeof state extends import('svelte/store').Writable<infer T>
      ? T
      : never,
  ) => void,
) {
  state.update((s) => {
    fn(s);
    return s;
  });
}
export function persistLayout() {
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => {
    void backend.appstate.set('layout', get(state).layout);
  }, 500);
}
let activeLayoutTransition: ViewTransition | undefined;

export function transitionState(update: () => void, type?: 'sidebar') {
  const reduced =
    typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  const startViewTransition =
    typeof document === 'undefined'
      ? undefined
      : document.startViewTransition?.bind(document);
  if (reduced || !startViewTransition) {
    update();
    return;
  }
  const transition = startViewTransition(async () => {
    const { focus, settingsPage } = get(state);
    activeLayoutTransition = transition;
    document.documentElement.classList.toggle(
      'sidebar-transition',
      type === 'sidebar' && !focus && !settingsPage,
    );
    update();
    await tick();
  });
  void transition.updateCallbackDone.catch(() => {});
  void transition.finished
    .catch(() => {})
    .then(() => {
      if (activeLayoutTransition !== transition) return;
      activeLayoutTransition = undefined;
      document.documentElement.classList.remove('sidebar-transition');
    });
}
export function togglePanel(id: string) {
  transitionState(
    () =>
      mutate((s) => {
        s.settingsPage = null;
        const p = s.layout.panels.find((p) => p.id === id);
        if (p) p.open = !p.open;
        else s.layout.panels.push({ id, open: true, height: 260 });
      }),
    'sidebar',
  );
  persistLayout();
}
export function openSettingsPage(pluginId?: string) {
  transitionState(() =>
    mutate((s) => {
      s.settingsPage = pluginId || 'general';
      s.focus = false;
    }),
  );
}
export function openInstalledPlugin(id: string) {
  openSettingsPage('plugins');
  const started = Date.now();
  const locate = () => {
    const row = document.querySelector(`[data-plugin-id="${CSS.escape(id)}"]`);
    if (row) row.scrollIntoView({ block: 'center' });
    else if (Date.now() - started < 3000) setTimeout(locate, 50);
  };
  setTimeout(locate);
}

function setUpdateStatus(status: UpdateStatus) {
  mutate((s) => {
    s.update = status;
  });
}
function patchUpdateStatus(patch: Partial<UpdateStatus>) {
  mutate((s) => {
    s.update = {
      supported: true,
      currentVersion: '',
      state: 'idle',
      ...s.update,
      ...patch,
    };
  });
}
export async function checkForUpdates() {
  patchUpdateStatus({ state: 'checking', error: undefined });
  try {
    const status = await backend.app.checkUpdate();
    setUpdateStatus(status);
    return status;
  } catch (e) {
    const err = normalizeError(e);
    patchUpdateStatus({
      state: 'error',
      error: err.detail || err.message,
    });
    return get(state).update as UpdateStatus;
  }
}
export async function downloadAndInstallUpdate() {
  patchUpdateStatus({ state: 'downloading', error: undefined });
  try {
    const status = await backend.app.downloadUpdate();
    setUpdateStatus(status);
    return status;
  } catch (e) {
    const err = normalizeError(e);
    patchUpdateStatus({
      state: 'error',
      error: err.detail || err.message,
    });
    return get(state).update as UpdateStatus;
  }
}
export async function restartForUpdate() {
  await backend.app.restartUpdate();
}
function subscribeUpdaterEvents() {
  backend.events.on('wails:updater:update-available', (release) => {
    patchUpdateStatus({
      state: 'available',
      version: release.version,
      notes: release.notes,
      progress: null,
      error: undefined,
    });
  });
  backend.events.on('wails:updater:no-update', () => {
    patchUpdateStatus({
      state: 'up-to-date',
      version: undefined,
      notes: undefined,
      progress: null,
      error: undefined,
    });
  });
  backend.events.on('wails:updater:download-progress', (progress) => {
    patchUpdateStatus({ state: 'downloading', progress });
  });
  backend.events.on('wails:updater:update-ready', (release) => {
    patchUpdateStatus({
      state: 'ready',
      version: release.version,
      notes: release.notes,
      progress: null,
      error: undefined,
    });
  });
  backend.events.on('wails:updater:error', (error) => {
    patchUpdateStatus({ state: 'error', error: error.message, progress: null });
  });
}

export function closeSettingsPage() {
  transitionState(() =>
    mutate((s) => {
      s.settingsPage = null;
    }),
  );
}
export function toggleSettings() {
  if (get(state).settingsPage) closeSettingsPage();
  else openSettingsPage();
}
export function movePanelToWindow(key: string) {
  transitionState(
    () =>
      mutate((s) => {
        const p = s.layout.panels.find((p) => p.id === key);
        if (p) p.open = false;
      }),
    'sidebar',
  );
  persistLayout();
}
export function restorePanel(key: string) {
  transitionState(
    () =>
      mutate((s) => {
        const p = s.layout.panels.find((p) => p.id === key);
        if (p) p.open = true;
        else s.layout.panels.push({ id: key, open: true, height: 260 });
      }),
    'sidebar',
  );
  persistLayout();
}
export const registry = {
  panel(p: Panel) {
    panels.update((ps) => [...ps, p]);
    mutate((s) => {
      if (!s.layout.sidebarOrder.includes(p.id))
        s.layout.sidebarOrder.push(p.id);
    });
    const off = commands.register({
      id: `core.togglePanel.${p.pluginId}.${p.id.split('/').at(-1)}`,
      title: '开关' + p.title,
      source: t('commands.core'),
      run: () => togglePanel(p.id),
    });
    return () => {
      off();
      panels.update((ps) => ps.filter((x) => x !== p));
    };
  },
  view(
    key: { pluginId: string; viewId: string },
    tree: ViewNode,
    onAction: View['onAction'],
  ) {
    const id = key.pluginId + '/' + key.viewId;
    views.update((v) => ({ ...v, [id]: { tree, onAction } }));
    return () =>
      views.update((v) => {
        delete v[id];
        return v;
      });
  },
  status(s: {
    id: string;
    pluginId: string;
    align: 'left' | 'right';
    text: string;
    command?: string;
  }) {
    statusItems.update((items) => [...items, s]);
    return {
      update(text: string) {
        statusItems.update((items) =>
          items.map((x) => (x === s ? Object.assign(s, { text }) : x)),
        );
      },
      dispose() {
        statusItems.update((items) => items.filter((x) => x !== s));
      },
    };
  },
  settingsPage(p: SettingsPage) {
    settingsPages.update((ps) => [...ps, p]);
    return () => settingsPages.update((ps) => ps.filter((x) => x !== p));
  },
  publishTarget(p: { id: string; name: string }) {
    targets.update((ts) => ({ ...ts, [p.id]: p.name }));
    return () =>
      targets.update((ts) => {
        delete ts[p.id];
        return ts;
      });
  },
  dialog(
    spec: DialogSpec,
    source: ActiveDialog['source'],
    onClose: ActiveDialog['onClose'],
    onAction: ActiveDialog['onAction'],
  ) {
    const item = {
      spec,
      source,
      onClose: (r: DialogResult) => {
        onClose(r);
        if (get(dialog) === item) {
          dialog.set(null);
          const next = queue.shift();
          if (next) dialog.set(next);
        } else {
          const i = queue.indexOf(item);
          if (i >= 0) queue.splice(i, 1);
        }
      },
      onAction,
    };
    if (get(dialog)) queue.push(item);
    else dialog.set(item);
    return {
      update(
        view: ViewNode,
        spec?: Partial<Omit<DialogSpec, 'view' | 'title'>>,
      ) {
        item.spec = { ...item.spec, ...spec, view };
        if (get(dialog) === item) dialog.set(item);
      },
      close(r: DialogResult) {
        item.onClose(r);
      },
    };
  },
  notify,
};
async function tree() {
  const library = await backend.workspace.current();
  mutate((s) => {
    s.library = library;
  });
  if (library) {
    const value = await backend.workspace.tree();
    mutate((s) => {
      s.tree = value;
    });
  }
}
export async function refreshHistory() {
  const a = editorHost.current();
  const history = a ? await backend.history.list(a.path) : [];
  if (editorHost.current()?.path === a?.path)
    mutate((s) => {
      s.history = history;
    });
}
export async function openArticle(
  path: string,
  opts?: { isNew?: boolean; cursor?: unknown },
) {
  await editorHost.openArticle(path, opts);
  mutate((s) => {
    s.selected = path;
    s.selectionKind = 'article';
  });
  await refreshHistory();
}
export function articleMenu(event: MouseEvent, path = '', kind = 'dir') {
  event.preventDefault();
  event.stopPropagation();
  mutate((s) => {
    s.selected = path;
    s.selectionKind = kind;
  });
  const dir = kind === 'dir' ? path : path.split('/').slice(0, -1).join('/');
  const command = (id: string, target: string) => () => {
    void commands.execute('core.' + id, target);
  };
  const create = [
    { label: t('shell.newArticle'), run: command('newArticle', dir) },
    { label: t('shell.newFolder'), run: command('newFolder', dir) },
  ];
  const items: import('../ui-kit/menu').MenuItem[] = path
    ? [{ label: '新建', children: create }]
    : create;
  if (path)
    items.push(
      { label: t('commands.rename'), key: 'F2', run: command('rename', path) },
      { label: t('commands.delete'), run: command('delete', path) },
      { label: t('commands.reveal'), run: command('reveal', path) },
    );
  openMenu(items, event.clientX, event.clientY);
}
function moveSelection(from: string, to: string) {
  mutate((s) => {
    if (s.selected === from) s.selected = to;
    else if (s.selected.startsWith(from + '/'))
      s.selected = to + s.selected.slice(from.length);
  });
}
export async function commitRename(value: string) {
  const item = get(state).rename;
  if (!item) return;
  mutate((s) => {
    s.rename = null;
  });
  try {
    const moved = await backend.workspace.rename(item.path, value, false);
    moveSelection(item.path, moved);
  } catch (e) {
    report(e);
  }
}
function parentDir() {
  const s = get(state);
  return s.selected
    ? s.selectionKind === 'dir'
      ? s.selected
      : s.selected.split('/').slice(0, -1).join('/')
    : editorHost.current()?.path.split('/').slice(0, -1).join('/') || '';
}
export async function setSetting(
  scope: string,
  key: string,
  value: unknown,
  decl?: SettingDecl,
) {
  if (decl) {
    if (
      decl.type === 'number' &&
      (typeof value !== 'number' ||
        !Number.isFinite(value) ||
        (decl.min !== undefined && value < decl.min) ||
        (decl.max !== undefined && value > decl.max))
    )
      throw Error('数值不合法');
    if (decl.type === 'enum' && !decl.options.some((x) => x.value === value))
      throw Error('选项不合法');
    if (
      (decl.type === 'boolean' && typeof value !== 'boolean') ||
      (decl.type === 'string' && typeof value !== 'string')
    )
      throw Error('内容不合法');
  }
  await backend.settings.set(scope, key, value);
}
export function applyTheme() {
  const s = get(state);
  const choices = s.plugins
    .filter((p) => p.enabled)
    .flatMap((p) =>
      (p.manifest?.contributes?.themes || []).map((theme) => ({
        ...theme,
        pluginId: p.id,
        version: p.manifest!.version,
      })),
    );
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const selected =
    choices.find((c) => `${c.pluginId}/${c.id}` === s.settings.theme) ||
    choices.find((c) => c.kind === (dark ? 'dark' : 'light'));
  const applyFallbackTheme = () => {
    if (selected) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  const href = selected
    ? `/plugins/${selected.pluginId}/${selected.css}?v=${selected.version}`
    : '';
  let link = document.getElementById('theme') as HTMLLinkElement | null;
  const currentHref =
    pendingThemeLink?.getAttribute('href') || link?.getAttribute('href') || '';
  if (currentHref === href) {
    applyFallbackTheme();
    return;
  }
  if (pendingThemeLink) {
    clearTimeout(pendingThemeTimer);
    pendingThemeLink.remove();
    pendingThemeLink = null;
  }
  const animated =
    !!link &&
    typeof matchMedia !== 'undefined' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const transitionId = ++themeTransitionSeq;
  if (animated) document.documentElement.classList.add('theme-switching');
  const finish = () => {
    if (!animated) return;
    setTimeout(() => {
      if (transitionId === themeTransitionSeq)
        document.documentElement.classList.remove('theme-switching');
    }, 320);
  };
  if (!href) {
    applyFallbackTheme();
    link?.remove();
    finish();
    return;
  }
  if (!link) {
    applyFallbackTheme();
    link = document.createElement('link');
    link.id = 'theme';
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
    return;
  }
  const current = link;
  const next = document.createElement('link');
  next.rel = 'stylesheet';
  next.href = href;
  let committed = false;
  const commit = () => {
    if (committed || pendingThemeLink !== next) return;
    committed = true;
    clearTimeout(timer);
    if (pendingThemeLink === next) pendingThemeLink = null;
    applyFallbackTheme();
    next.id = 'theme';
    current.remove();
    finish();
  };
  const cancel = () => {
    if (committed || pendingThemeLink !== next) return;
    committed = true;
    clearTimeout(timer);
    if (pendingThemeLink === next) pendingThemeLink = null;
    next.remove();
    if (transitionId === themeTransitionSeq)
      document.documentElement.classList.remove('theme-switching');
  };
  const timer = setTimeout(cancel, 5000);
  pendingThemeLink = next;
  pendingThemeTimer = timer;
  next.addEventListener('load', commit, { once: true });
  next.addEventListener('error', cancel, { once: true });
  document.head.append(next);
}
// openUrlInstall implements D8: resolve the URL, show the preview with the
// risk sentence, install only after confirmation. Cancellation discards the
// staged preview.
export function openUrlInstall() {
  let token = '',
    resolved = false,
    closed = false,
    pending = false,
    current: import('../bridge').MarketPreview | null = null,
    entered = '';
  const inputView = (error = '', value = entered): DialogSpec['view'] => ({
    type: 'stack',
    gap: 10,
    children: [
      {
        type: 'input',
        id: 'url',
        value,
        placeholder: t('market.urlPlaceholder'),
      } as never,
      ...(error ? [{ type: 'text', text: error } as never] : []),
    ],
  });
  const previewView = (
    p: import('../bridge').MarketPreview,
    error = '',
  ): DialogSpec['view'] => ({
    type: 'stack',
    gap: 10,
    children: [
      { type: 'text', text: t('market.risk') } as never,
      { type: 'text', text: p.name } as never,
      { type: 'text', text: `插件 id ${p.id}` } as never,
      {
        type: 'text',
        text: `${t('market.version')} ${p.installed ? p.installed + ' → ' : ''}${p.version}`,
      } as never,
      ...(p.author
        ? [{ type: 'text', text: `作者 ${p.author}` } as never]
        : []),
      { type: 'text', text: `地址 ${p.source}` } as never,
      ...(error ? [{ type: 'text', text: error } as never] : []),
    ],
  });
  const inputButtons = () => [
    { id: 'cancel', label: '取消' },
    { id: 'fetch', label: t('market.fetch'), variant: 'primary' as const },
  ];
  const previewButtons = () => [
    { id: 'cancel', label: '取消' },
    { id: 'install', label: t('market.install'), variant: 'primary' as const },
  ];
  const showInput = (error = '') =>
    handle.update(inputView(error), {
      buttons: inputButtons(),
      busyButton: 'fetch',
    });
  const showPreview = (error = '') => {
    if (!current) return;
    handle.update(previewView(current, error), {
      buttons: previewButtons(),
      busyButton: 'install',
    });
  };
  const resolve = async (url: string) => {
    if (!url) {
      showInput();
      return;
    }
    try {
      const p = await backend.market.resolve(url.trim());
      if (closed) {
        void backend.market.discardPreview(p.token);
        return;
      }
      token = p.token;
      current = p;
      resolved = true;
      showPreview();
    } catch (e) {
      const err = normalizeError(e);
      showInput(errorText(err.code, { ...err.params, context: 'market' }));
    }
  };
  const install = async () => {
    if (!token) return;
    try {
      const installedPlugin = await backend.market.installPreview(token);
      resolved = false;
      token = '';
      current = null;
      handle.close({ button: 'install', values: {} });
      openInstalledPlugin(installedPlugin.id);
    } catch (e) {
      const err = normalizeError(e);
      showPreview(errorText(err.code, { ...err.params, context: 'market' }));
    }
  };
  const handle = registry.dialog(
    {
      title: t('market.urlTitle'),
      view: inputView(),
      buttons: inputButtons(),
      busyButton: 'fetch',
      onBusyClick: (values) => {
        if (pending) return;
        pending = true;
        if (!resolved) {
          entered = String(values.url || '');
          void resolve(entered).finally(() => {
            pending = false;
          });
        } else
          void install().finally(() => {
            pending = false;
          });
      },
    },
    {},
    () => {
      closed = true;
      if (resolved && token) void backend.market.discardPreview(token);
    },
    () => {},
  );
}
export function scheduleMarketAutoCheck() {
  setTimeout(() => {
    if (get(state).settings['plugins.autoCheckUpdates'] !== false)
      backend.market.checkUpdates(true).catch(() => {});
  }, 5000);
}
export async function initialize() {
  backend.events.on('app:notice', notify);
  const [settings, plugins, os] = await Promise.all([
    backend.settings.getAll('core'),
    backend.plugin.list(),
    backend.platform.os(),
  ]);
  mutate((s) => Object.assign(s, { settings, plugins, os }));
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener(
    'change',
    applyTheme,
  );
  const external =
    new URLSearchParams(location.search).get('window') === 'plugin';
  if (external) {
    backend.events.on('settings:changed', (e) => {
      if (e.scope === 'core') {
        mutate((s) => {
          s.settings = { ...s.settings, [e.key]: e.value };
        });
        applyTheme();
      }
    });
    backend.events.on('plugin:changed', async () => {
      const plugins = await backend.plugin.list();
      mutate((s) => {
        s.plugins = plugins;
      });
      applyTheme();
    });
    return;
  }
  const [layout, library, last, queued, update] = await Promise.all([
    backend.appstate.get<LayoutState>('layout'),
    backend.appstate.get<string | LibraryInfo>('library'),
    backend.appstate.get<{ library: string; path: string; cursor: unknown }>(
      'lastArticle',
    ),
    backend.app.consumeNotices(),
    backend.app.updateStatus().catch(() => null),
  ]);
  mutate((s) => {
    s.update = update;
  });
  subscribeUpdaterEvents();
  if (update?.supported && update.state === 'idle') void checkForUpdates();
  mutate((s) => {
    s.layout = layout
      ? { ...structuredClone(defaults), ...layout }
      : structuredClone(defaults);
  });
  queued.forEach(notify);
  try {
    if (library)
      await backend.workspace.open(
        typeof library === 'string' ? library : library.path,
      );
    await tree();
    const current = get(state).library;
    if (last && last.library === current?.path)
      await openArticle(last.path, { cursor: last.cursor });
  } catch (e) {
    report(e);
  }
  backend.events.on('workspace:tree-changed', () => {
    void tree().catch(report);
  });
  backend.events.on('document:moved', ({ from, to }) => {
    moveSelection(from, to);
  });
  backend.events.on('document:meta-changed', () => {
    void refreshHistory().catch(report);
  });
  backend.events.on('document:external-change', () => {
    void refreshHistory().catch(report);
  });
  backend.events.on('settings:changed', (e) => {
    if (e.scope === 'core') {
      mutate((s) => {
        s.settings = { ...s.settings, [e.key]: e.value };
      });
      applyTheme();
    }
  });
  backend.events.on('plugin:changed', async () => {
    const plugins = await backend.plugin.list();
    mutate((s) => {
      s.plugins = plugins;
    });
    applyTheme();
  });
  backend.events.on('market:updates', (e) => {
    void refreshUpdates();
    if (e.notify.length)
      notify({
        level: 'info',
        title: t('market.updatesBody', { count: e.notify.length }),
        actionLabel: '查看',
        actionCommand: 'core.openPluginManager',
      });
  });
  void refreshUpdates();
  editorHost.onDidChangeCurrent((a) => {
    mutate((s) => {
      s.article = a;
    });
    void refreshHistory().catch(report);
  });
  editorHost.errors.subscribe((e) => {
    if (e)
      notify({
        level: 'error',
        title: '编辑器加载失败',
        detail: e.error.message,
        pluginId: e.pluginId,
      });
  });
  mutate((s) => {
    s.article = editorHost.current();
  });
  editorHost.onDidChangeContent(() =>
    mutate((s) => {
      s.article = editorHost.current();
    }),
  );
  let notifiedError: unknown;
  editorHost.status.subscribe((status) => {
    if (
      status.kind === 'failed' &&
      get(state).settings['statusBar.visible'] === false &&
      status.error !== notifiedError
    ) {
      notifiedError = status.error;
      report(status.error);
    }
  });
  commands.setArticleOpener((p) => {
    void openArticle(p).catch(report);
  });
  commands.installShortcuts(os);
  const add = (
    id: string,
    title: string,
    run: (...args: unknown[]) => unknown,
    keybinding?: string,
    needsLibrary = false,
    scope?: 'articleList',
  ) =>
    commands.register({
      id: 'core.' + id,
      title,
      source: t('commands.core'),
      run: async (...args) => {
        try {
          return await run(...args);
        } catch (e) {
          report(e);
        }
      },
      keybinding,
      scope,
      enabled: () => !needsLibrary || !!get(state).library,
    });
  add(
    'openLibrary',
    '打开文章库',
    async () => {
      const folder = await backend.platform.pickFolder('打开文章库');
      if (!folder) return;
      await editorHost.flushAll();
      await editorHost.closeLibrary();
      await backend.workspace.open(folder);
      await backend.appstate.set('library', folder);
      await tree();
    },
    'Mod+O',
  );
  add(
    'newArticle',
    t('shell.newArticle'),
    async (explicit) => {
      const p = await backend.workspace.createArticle(
        typeof explicit === 'string' ? explicit : parentDir(),
      );
      await openArticle(p, { isNew: true });
    },
    'Mod+N',
    true,
  );
  add(
    'newFolder',
    t('shell.newFolder'),
    async (explicit) => {
      const created = await backend.workspace.createDir(
        typeof explicit === 'string' ? explicit : parentDir(),
        '',
      );
      await tree();
      mutate((s) => {
        s.selected = created;
        s.selectionKind = 'dir';
        s.rename = {
          path: created,
          name: created.split('/').pop() || created,
        };
      });
    },
    undefined,
    true,
  );
  const operationTarget = (explicit?: unknown) =>
    typeof explicit === 'string'
      ? explicit
      : commands.isScopeActive()
        ? get(state).selected
        : editorHost.current()?.path;
  add(
    'rename',
    t('commands.rename'),
    (explicit) => {
      const p = operationTarget(explicit);
      if (p)
        mutate((s) => {
          s.rename = {
            path: p,
            name: p.split('/').pop()!.replace(/\.md$/, ''),
          };
        });
    },
    'F2',
    true,
    'articleList',
  );
  add(
    'delete',
    t('commands.delete'),
    (explicit) => {
      const p = operationTarget(explicit);
      if (p) return backend.workspace.trash(p);
    },
    'Delete',
    true,
    'articleList',
  );
  add(
    'reveal',
    t('commands.reveal'),
    (explicit) => backend.workspace.reveal(operationTarget(explicit) || ''),
    undefined,
    true,
  );
  add(
    'quickOpen',
    t('shell.quickOpen'),
    () => commands.openPalette('files'),
    'Mod+P',
    true,
  );
  add(
    'commandPalette',
    t('commands.palette'),
    () => commands.openPalette('commands'),
    'Mod+Shift+P',
  );
  add(
    'toggleArticleList',
    '开关文章列表',
    () => {
      transitionState(
        () =>
          mutate((s) => {
            s.settingsPage = null;
            s.layout.articleList.open = !s.layout.articleList.open;
          }),
        'sidebar',
      );
      persistLayout();
    },
    'Mod+Shift+E',
  );
  add('toggleHistory', '开关发布历史面板', () => togglePanel('core.history'));
  add(
    'toggleFocus',
    t('commands.focus'),
    () =>
      transitionState(() =>
        mutate((s) => {
          s.focus = !s.focus;
        }),
      ),
    'Mod+Shift+F',
  );
  add('openSettings', '打开设置', () => openSettingsPage(), 'Mod+,');
  add('openPluginManager', '打开已安装插件', () => openSettingsPage('plugins'));
  add('openPluginMarket', '打开插件市场', () => openSettingsPage('market'));
  add('checkPluginUpdates', '检查插件更新', async () => {
    await backend.market.checkUpdates(false);
    await refreshUpdates();
  });
  add('installPluginFromUrl', '从 URL 安装插件', () => openUrlInstall());
  add('switchTheme', t('commands.theme'), () => {
    const choices = [
      { id: 'system', name: t('settings.system') },
      ...get(state)
        .plugins.filter((p) => p.enabled)
        .flatMap((p) =>
          (p.manifest?.contributes?.themes || []).map((theme) => ({
            ...theme,
            id: `${p.id}/${theme.id}`,
          })),
        ),
    ];
    const handle = registry.dialog(
      {
        title: t('commands.theme'),
        view: {
          type: 'stack',
          gap: 5,
          children: choices.map((choice) => ({
            type: 'button',
            id: choice.id,
            label: choice.name,
            variant: 'text',
          })),
        },
        buttons: [{ id: 'cancel', label: '取消' }],
      },
      {},
      () => {},
      (action) => {
        if (
          action.action === 'click' &&
          choices.some((choice) => choice.id === action.nodeId)
        )
          void setSetting('core', 'theme', action.nodeId)
            .then(() => handle.close({ button: action.nodeId, values: {} }))
            .catch(report);
      },
    );
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || get(dialog)) return;
    if (get(state).settingsPage) closeSettingsPage();
    else if (get(state).focus)
      transitionState(() =>
        mutate((s) => {
          s.focus = false;
        }),
      );
  });
}
