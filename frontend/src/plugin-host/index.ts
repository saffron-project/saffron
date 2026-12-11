import {
  type DialogResult,
  type DialogSpec,
  type DropHandler,
  type FetchInit,
  type Manifest,
  type PublishTargetImpl,
  RpcPeer,
  type RunRequest,
  SaffronError,
  type TargetInfo,
  type ViewAction,
  type ViewNode,
} from '@saffron/plugin-api';
import {
  backend,
  base64,
  bytes,
  normalizeError,
  type PluginInfo,
  type WindowInfo,
} from '../bridge';
import * as commands from '../commands';
import { editorHost } from '../editor-host';
import { errorText } from '../i18n';
import {
  movePanelToWindow,
  openSettingsPage,
  registry,
  restorePanel,
} from '../shell';
import { PluginDialogs } from './dialogs';
import {
  createWatchdogState,
  type WatchdogState,
  watchdogPong,
  watchdogTick,
} from './watchdog';
export type PluginState = 'disabled' | 'starting' | 'active' | 'failed';
interface Running {
  info: PluginInfo;
  worker: Worker;
  peer: RpcPeer;
  state: PluginState;
  cleanups: (() => void)[];
  registrations: Map<string, () => void>;
  commandImpls: Map<string, { run: () => unknown; enabled: boolean }>;
  views: Map<string, ViewNode>;
  actions: Map<string, ((a: ViewAction) => void)[]>;
  windows: Map<string, WindowInfo>;
  watchdogState: WatchdogState;
  watchdog: ReturnType<typeof setInterval>;
  activation: Promise<void>;
  dialogs: PluginDialogs;
  stopped?: boolean;
}
const running = new Map<string, Running>(),
  failed = new Set<string>(),
  targets = new Map<
    string,
    { decl: TargetInfo; impl?: PublishTargetImpl; owner: Running }
  >(),
  drops: { owner: Running; mimeTypes: string[]; handler: DropHandler }[] = [],
  targetListeners = new Set<() => void>(),
  publishLocks = new Map<string, Promise<unknown>>();
let serial = 0;
const notices = new Map<string, number>(),
  programmatic = new Set<string>();
export function state(id: string): PluginState {
  return running.get(id)?.state || (failed.has(id) ? 'failed' : 'disabled');
}
const changedTargets = () =>
  targetListeners.forEach((fn) => {
    fn();
  });
function report(id: string, error: unknown) {
  const err = normalizeError(error),
    key = id + err.message;
  if (Date.now() - (notices.get(key) || 0) < 10000) return;
  notices.set(key, Date.now());
  registry.notify({
    level: 'error',
    pluginId: id,
    title: id + '：' + errorText(err.code, err.params),
    detail: err.detail || err.message,
  });
}
function dispose(r: Running, graceful = false) {
  if (r.stopped) return Promise.resolve();
  r.stopped = true;
  clearInterval(r.watchdog);
  for (const fn of r.cleanups.splice(0)) fn();
  for (const fn of r.registrations.values()) fn();
  r.registrations.clear();
  for (const [id, t] of targets) if (t.owner === r) targets.delete(id);
  for (let i = drops.length - 1; i >= 0; i--)
    if (drops[i].owner === r) drops.splice(i, 1);
  for (const w of r.windows.values()) {
    programmatic.add(w.windowId);
    void backend.app.closePluginWindow(w.windowId);
  }
  r.dialogs.dispose();
  running.delete(r.info.id);
  changedTargets();
  const terminate = () => {
    r.peer.close();
    r.worker.terminate();
  };
  if (graceful)
    return r.peer
      .request('deactivate', [], 2000)
      .catch(() => {})
      .finally(terminate);
  terminate();
  return Promise.resolve();
}
function addRegistration(r: Running, fn: () => void) {
  const id = 'registration-' + ++serial;
  r.registrations.set(id, fn);
  return id;
}
function localError(e: unknown) {
  const err = normalizeError(e);
  return new SaffronError(
    err.code,
    errorText(err.code, err.params),
    err.detail || err.message,
    err.params,
  );
}
export async function runPublish(
  id: string,
  req: RunRequest,
  progress?: (text: string) => void,
) {
  const key = JSON.stringify([id, req.accountId, req.path]);
  const previous = publishLocks.get(key) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const t = targets.get(id);
      if (!t?.impl || t.owner.state !== 'active')
        throw new SaffronError('not_found', '发布目标不可用');
      await editorHost.flush(req.path);
      const d = await backend.document.read(req.path);
      const accounts = t.decl.needsAccount ? await t.impl.listAccounts?.() : [];
      const account = t.decl.needsAccount
        ? accounts?.find((a) => a.id === req.accountId)
        : null;
      if (t.decl.needsAccount && !account)
        throw new SaffronError('not_found', '找不到该账号');
      return t.impl.publish(
        {
          article: {
            path: d.path,
            body: d.body,
            meta: d.meta,
            title: String(
              d.meta.title || d.path.split('/').pop()!.replace(/\.md$/, ''),
            ),
          },
          account: account || null,
          options: req.options,
        },
        progress || (() => {}),
      );
    });
  publishLocks.set(key, next);
  try {
    return await next;
  } finally {
    if (publishLocks.get(key) === next) publishLocks.delete(key);
  }
}
async function launch(info: PluginInfo) {
  const manifest = info.manifest!;
  if (!manifest.main) return;
  const worker = new Worker(
      `/plugins/${info.id}/${manifest.main}?v=${manifest.version}`,
      { type: 'module', name: info.id },
    ),
    peer = new RpcPeer(worker);
  let activateResolve: () => void, activateReject: (e: unknown) => void;
  const activation = new Promise<void>((resolve, reject) => {
    activateResolve = resolve;
    activateReject = reject;
  });
  const r: Running = {
    info,
    worker,
    peer,
    state: 'starting',
    cleanups: [],
    registrations: new Map(),
    commandImpls: new Map(),
    views: new Map(),
    actions: new Map(),
    windows: new Map(),
    watchdogState: createWatchdogState(),
    watchdog: undefined as any,
    activation,
    dialogs: undefined as unknown as PluginDialogs,
  };
  running.set(info.id, r);
  failed.delete(info.id);
  const c = manifest.contributes || {};
  const register = (method: string, fn: (...args: any[]) => any) =>
    peer.handle(method, async (...args: any[]) => {
      try {
        if (r.stopped && !/^(storage|secrets)\./.test(method))
          throw new SaffronError('locked', '插件已停用');
        return await fn(...args);
      } catch (e) {
        throw localError(e);
      }
    });
  const checkDeclared = (id: string, ids: string[]) => {
    if (!ids.includes(id))
      throw new SaffronError('invalid', '未声明的贡献点：' + id);
  };
  for (const cmd of c.commands || []) {
    r.cleanups.push(
      commands.register({
        ...cmd,
        source: manifest.name,
        pluginId: info.id,
        enabled: () => r.commandImpls.get(cmd.id)?.enabled ?? true,
        run: async () => {
          await activation;
          const impl = r.commandImpls.get(cmd.id);
          if (!impl) throw new SaffronError('not_found', '命令未注册');
          return impl.run();
        },
      }),
    );
  }
  for (const panel of c.panels || []) {
    const key = info.id + '/' + panel.id;
    r.cleanups.push(
      registry.panel({
        ...panel,
        id: key,
        pluginId: info.id,
        window: !!panel.window,
        onOpenWindow: () => {
          void openWindow(panel.id).catch((e) => report(info.id, e));
        },
      }),
    );
  }
  if (c.settings?.length || c.settingsPage)
    r.cleanups.push(
      registry.settingsPage({
        pluginId: info.id,
        name: manifest.name,
        decls: c.settings || [],
        viewId: c.settingsPage?.view,
        keywords: c.settingsPage?.keywords || [],
      }),
    );
  for (const decl of c.publishTargets || []) {
    if (targets.has(decl.id)) {
      report(info.id, new SaffronError('invalid', '发布目标重复：' + decl.id));
      continue;
    }
    targets.set(decl.id, { decl: { ...decl, pluginId: info.id }, owner: r });
    r.cleanups.push(registry.publishTarget(decl));
  }
  changedTargets();
  register('commands.register', (id, def) => {
    checkDeclared(
      id,
      (c.commands || []).map((x) => x.id),
    );
    r.commandImpls.set(id, { run: def.run, enabled: def.enabled ?? true });
    return addRegistration(r, () => r.commandImpls.delete(id));
  });
  peer.on('commands.enabled', ({ id, enabled }: any) => {
    const cmd = r.commandImpls.get(id);
    if (cmd) cmd.enabled = enabled;
  });
  peer.on('cb.dispose', (id: any) => {
    for (const key of Array.isArray(id) ? id : [id]) {
      r.registrations.get(key)?.();
      r.registrations.delete(key);
    }
  });
  for (const [ns, methods] of [
    ['storage', ['get', 'set', 'delete']],
    ['secrets', ['get', 'set', 'delete']],
  ] as const)
    for (const method of methods)
      register(`${ns}.${method}`, async (...args: any[]) => {
        const names = {
          get: ns === 'storage' ? 'storageGet' : 'secretGet',
          set: ns === 'storage' ? 'storageSet' : 'secretSet',
          delete: ns === 'storage' ? 'storageDelete' : 'secretDelete',
        };
        const service = ns === 'storage' ? backend.plugin : backend.platform;
        const value = await (service as any)[names[method]](info.id, ...args);
        return value === null ? undefined : value;
      });
  register('workspace.current', () => editorHost.current());
  register('workspace.getCurrentContent', () => editorHost.getContent());
  register('workspace.readFile', (p) => backend.workspace.readFile(p));
  register('workspace.writeAsset', (p, n, d) =>
    backend.workspace.writeAsset(p, n, d),
  );
  register('workspace.pickFiles', (o) => backend.platform.pickFiles(o));
  register('workspace.onDidChangeCurrent', (cb) =>
    addRegistration(r, editorHost.onDidChangeCurrent(cb)),
  );
  register('workspace.onDidChangeContent', (cb) =>
    addRegistration(r, editorHost.onDidChangeContent(cb)),
  );
  register('workspace.onDidChangeMeta', (cb) =>
    addRegistration(
      r,
      backend.events.on('document:meta-changed', (e) => cb(e.path)),
    ),
  );
  register('settings.onDidChange', (cb) =>
    addRegistration(
      r,
      backend.events.on('settings:changed', (e) => {
        if (e.scope === info.id) cb(e.key, e.value);
      }),
    ),
  );
  r.cleanups.push(
    backend.events.on('settings:changed', (e) => {
      if (e.scope === info.id)
        peer.event('settings:changed', { key: e.key, value: e.value });
    }),
  );
  register('publishHistory.list', (p) => backend.history.list(p));
  register('publishHistory.add', (p, record) => backend.history.add(p, record));
  register('clipboard.write', (value) =>
    backend.platform.writeClipboard(value),
  );
  register('shell.openExternal', (url) => backend.platform.openExternal(url));
  register('editor.insertMarkdown', (md) => editorHost.insertMarkdown(md));
  register('editor.registerDropHandler', (options, handler) => {
    const item = { owner: r, ...options, handler };
    drops.push(item);
    return addRegistration(r, () => {
      const i = drops.indexOf(item);
      if (i >= 0) drops.splice(i, 1);
    });
  });
  register('net.fetch', async (url: string, init: FetchInit = {}) => {
    const body = init.body;
    const response = await backend.netproxy.fetch({
      pluginId: info.id,
      url,
      method: init.method,
      headers: init.headers,
      timeoutMs: Math.min(init.timeoutMs ?? 30000, 120000),
      responseType: init.responseType === 'bytes' ? 'base64' : 'text',
      proxy: init.proxy,
      ...(typeof body === 'string'
        ? { bodyText: body }
        : body instanceof Uint8Array
          ? { bodyBase64: base64(body) }
          : body
            ? {
                multipart: body.multipart.map((p) => ({
                  name: p.name,
                  fileName: p.fileName,
                  contentType: p.contentType,
                  ...(typeof p.data === 'string'
                    ? { text: p.data }
                    : { base64: base64(p.data) }),
                })),
              }
            : {}),
    });
    return {
      ...response,
      body:
        init.responseType === 'bytes'
          ? bytes(response.body)
          : init.responseType === 'json'
            ? JSON.parse(response.body)
            : response.body,
    };
  });
  register('publish.registerTarget', (id, impl) => {
    checkDeclared(
      id,
      (c.publishTargets || []).map((x) => x.id),
    );
    const target = targets.get(id);
    if (target?.owner !== r)
      throw new SaffronError('invalid', '目标不属于当前插件');
    target.impl = impl;
    changedTargets();
    return addRegistration(r, () => {
      target.impl = undefined;
    });
  });
  register('publish.list', () => [...targets.values()].map((x) => x.decl));
  register('publish.listAccounts', async (id) => {
    const t = targets.get(id);
    if (!t) throw new SaffronError('not_found', '发布目标不可用');
    await t.owner.activation;
    return t.impl?.listAccounts?.() || [];
  });
  register('publish.addAccount', async (id, opts) => {
    const t = targets.get(id);
    if (!t) throw new SaffronError('not_found', '发布目标不可用');
    await t.owner.activation;
    return t.impl?.addAccount?.(opts) ?? null;
  });
  register('publish.run', runPublish);
  register('publish.onDidChangeTargets', (cb) => {
    targetListeners.add(cb);
    return addRegistration(r, () => targetListeners.delete(cb));
  });
  register('publish.notifyAccountsChanged', (id) => {
    if (targets.get(id)?.owner !== r)
      throw new SaffronError('invalid', '目标不属于当前插件');
    changedTargets();
  });
  function action(viewId: string, a: ViewAction) {
    for (const cb of r.actions.get(viewId) || [])
      void Promise.resolve(cb(a)).catch((e) => report(info.id, e));
  }
  register('ui.setView', (viewId, tree) => {
    r.views.set(viewId, tree);
    const stop = registry.view({ pluginId: info.id, viewId }, tree, (a) =>
      action(viewId, a),
    );
    if (!r.registrations.has('view:' + viewId))
      r.registrations.set('view:' + viewId, () => stop());
    backend.events.emit('view:updated', { pluginId: info.id, viewId, tree });
    if (viewId === 'dialog') r.dialogs.update(tree);
  });
  register('ui.onAction', (viewId, cb) => {
    const list = r.actions.get(viewId) || [];
    list.push(cb);
    r.actions.set(viewId, list);
    return addRegistration(r, () => {
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    });
  });
  const statuses = new Map<string, ReturnType<typeof registry.status>>();
  register('ui.setStatus', (id, item) => {
    const decl = c.statusItems?.find((x) => x.id === id);
    if (!decl) throw new SaffronError('invalid', '未声明状态项');
    if (!item) {
      statuses.get(id)?.dispose();
      statuses.delete(id);
    } else if (statuses.has(id)) statuses.get(id)!.update(item.text);
    else {
      const handle = registry.status({
        ...decl,
        ...item,
        pluginId: info.id,
        command: r.commandImpls.has(item.command) ? item.command : undefined,
      });
      statuses.set(id, handle);
      r.cleanups.push(() => handle.dispose());
    }
  });
  async function openWindow(panelId: string) {
    const p = c.panels?.find((x) => x.id === panelId && x.window);
    if (!p) throw new SaffronError('invalid', '面板不可外置');
    const w = await backend.app.openPluginWindow(info.id, panelId, p.title);
    r.windows.set(panelId, w);
    movePanelToWindow(info.id + '/' + panelId);
  }
  register('ui.openWindow', openWindow);
  register('ui.closeWindow', async (panelId) => {
    const w = r.windows.get(panelId);
    if (w) {
      programmatic.add(w.windowId);
      await backend.app.closePluginWindow(w.windowId);
      r.windows.delete(panelId);
      restorePanel(info.id + '/' + panelId);
    }
  });
  register('ui.onDidCloseWindow', (cb) =>
    addRegistration(
      r,
      backend.events.on('app:plugin-window-closed', (w) => {
        if (w.pluginId === info.id) cb(w.viewId);
      }),
    ),
  );
  register('ui.openSettings', (id) => openSettingsPage(id || info.id));
  register('ui.notify', (n) => registry.notify({ ...n, pluginId: info.id }));
  r.dialogs = new PluginDialogs(
    (spec, done) =>
      registry.dialog(
        spec,
        { pluginId: info.id, windowId: 'main' },
        done,
        (a) => action('dialog', a),
      ),
    (windowId, spec, done) => {
      let currentSpec = spec,
        stopped = false;
      const send = () => {
        const { onBusyClick, ...serializable } = currentSpec;
        backend.events.emit('view:dialog', {
          kind: 'spec',
          pluginId: info.id,
          windowId,
          spec: serializable,
        });
      };
      const stop = backend.events.onUi('view:dialog', (event) => {
        if (
          stopped ||
          event.pluginId !== info.id ||
          event.windowId !== windowId
        )
          return;
        if (event.kind === 'busy') currentSpec.onBusyClick?.(event.values);
        else if (event.kind === 'result') {
          stopped = true;
          stop();
          done(event.result);
        }
      });
      send();
      return {
        update(view) {
          currentSpec = { ...currentSpec, view };
          send();
        },
        close(result) {
          stopped = true;
          stop();
          backend.events.emit('view:dialog', {
            kind: 'result',
            pluginId: info.id,
            windowId,
            result,
          });
        },
        stop() {
          stopped = true;
          stop();
        },
      };
    },
  );
  register(
    'ui.showDialog',
    (spec: DialogSpec, opts: { windowId?: string } = {}) => {
      const windowId = opts.windowId || 'main';
      if (
        windowId !== 'main' &&
        ![...running.values()].some((owner) =>
          [...owner.windows.values()].some((w) => w.windowId === windowId),
        )
      )
        throw new SaffronError('not_found', '找不到窗口');
      return r.dialogs.show(spec, windowId);
    },
  );
  register('ui.updateDialog', (view) => r.dialogs.update(view));
  register('ui.closeDialog', (result) => r.dialogs.close(result));
  r.cleanups.push(
    backend.events.on('app:plugin-window-closed', (w) =>
      r.dialogs.cancelWindow(w.windowId),
    ),
  );

  r.cleanups.push(
    backend.events.onUi('view:request', (e) => {
      const tree = r.views.get(e.viewId);
      if (e.pluginId === info.id && tree)
        backend.events.emit('view:updated', { ...e, tree });
    }),
  );
  r.cleanups.push(
    backend.events.onUi('view:action', (e) => {
      if (e.pluginId === info.id && e.windowId === e.action.windowId)
        action(e.viewId, e.action);
    }),
  );
  const timeout = setTimeout(() => {
    activateReject(new SaffronError('timeout', '插件启动超时'));
  }, 10000);
  worker.addEventListener('message', (e) => {
    if (e.data.type === 'pong') watchdogPong(r.watchdogState);
    if (e.data.type === 'error') report(info.id, e.data.error);
    if (e.data.type === 'ready') {
      void backend.settings
        .getAll(info.id)
        .then((settings) =>
          peer.request(
            'activate',
            [
              {
                manifest,
                settings: {
                  ...Object.fromEntries(
                    (c.settings || []).map((d) => [d.key, d.default]),
                  ),
                  ...settings,
                },
              },
            ],
            10000,
          ),
        )
        .then(() => {
          clearTimeout(timeout);
          if (!r.stopped) {
            r.state = 'active';
            activateResolve();
          }
        })
        .catch(activateReject);
    }
  });
  worker.addEventListener('error', (e) => {
    console.error('Worker error', e.filename, e.lineno, e.colno, e.message);
    report(info.id, e.error || new Error(e.message));
    activateReject(e.error || new Error(e.message));
  });
  r.watchdog = setInterval(() => {
    watchdogTick(
      r.watchdogState,
      Date.now(),
      (n) => worker.postMessage({ type: 'ping', n }),
      () => {
        failed.add(info.id);
        report(info.id, new SaffronError('timeout', '插件无响应'));
        dispose(r);
      },
    );
  }, 1000);
  void activation.catch((e) => {
    clearTimeout(timeout);
    failed.add(info.id);
    report(info.id, e);
    dispose(r);
  });
}
export async function start() {
  let queue = Promise.resolve();
  async function reconcile() {
    const infos = await backend.plugin.list();
    for (const r of [...running.values()]) {
      const p = infos.find((i) => i.id === r.info.id);
      if (
        !p?.enabled ||
        JSON.stringify(p.manifest) !== JSON.stringify(r.info.manifest)
      ) {
        await dispose(r, true);
      }
    }
    for (const info of infos)
      if (
        info.enabled &&
        ['feature', 'publish'].includes(info.manifest?.type || '') &&
        !running.has(info.id) &&
        !failed.has(info.id)
      )
        await launch(info);
  }
  backend.events.on('plugin:changed', ({ id }) => {
    failed.delete(id);
    queue = queue.then(reconcile).catch((e) => report(id, e));
  });
  backend.events.on('app:plugin-window-closed', (w) => {
    const r = running.get(w.pluginId);
    r?.windows.delete(w.viewId);
    if (!programmatic.delete(w.windowId))
      restorePanel(w.pluginId + '/' + w.viewId);
  });
  editorHost.setDropHandler(async (files, article) => {
    for (const d of drops) {
      const selected = files.filter((f) =>
        d.mimeTypes.some((m) =>
          m.endsWith('/*')
            ? (f.type || 'application/octet-stream').startsWith(m.slice(0, -1))
            : m === (f.type || 'application/octet-stream'),
        ),
      );
      const valid = selected.filter((f) => {
        if (f.size <= 20 * 1024 * 1024) return true;
        registry.notify({
          level: 'error',
          title: errorText('invalid', { limitMB: 20, name: f.name }),
        });
        return false;
      });
      if (!valid.length) continue;
      const result = await d.handler(
        await Promise.all(
          valid.map(async (f) => ({
            name: f.name,
            type: f.type,
            data: new Uint8Array(await f.arrayBuffer()),
          })),
        ),
        article,
      );
      if (result !== undefined) return result;
    }
    return undefined;
  });
  await reconcile();
}
