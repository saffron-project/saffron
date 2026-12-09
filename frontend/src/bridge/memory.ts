import type {
  ErrorCode,
  ErrorParams,
  PublishRecord,
} from '@saffron/plugin-api';
import { fail } from './errors';
import type {
  Backend,
  Doc,
  MarketCatalog,
  MarketEntry,
  MarketUpdate,
  MemoryControl,
  MemorySeed,
  NetproxyRequest,
  NetproxyResponse,
  PluginInfo,
  SaveRequest,
  TreeNode,
  UpdateSource,
  UpdateStatus,
} from './types';

function validUpdateSource(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const source = value as Partial<UpdateSource>;
  if (!['stable', 'nightly'].includes(source.channel || '')) return false;
  if (!['default', 'custom'].includes(source.mode || '')) return false;
  if (source.url !== undefined && typeof source.url !== 'string') return false;
  const raw = source.url || '';
  if (source.mode === 'custom' && !raw.trim()) return false;
  if (!raw) return true;
  const trimmed = raw.trim();
  if (trimmed !== raw || /\s/.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !!url.host &&
      !url.username &&
      !url.password &&
      !url.hash
    );
  } catch {
    return false;
  }
}
export function createMemoryBackend(
  seed: MemorySeed = {},
): Backend & { control: MemoryControl } {
  const enc = new TextEncoder(),
    dec = new TextDecoder();
  let epoch = 1,
    serial = 0,
    library = seed.library
      ? { path: seed.library.path, name: seed.library.path.split('/').pop()! }
      : null;
  const files = new Map(
    Object.entries(seed.library?.files || {}).map(([p, v]) => [
      p,
      typeof v === 'string' ? enc.encode(v) : v,
    ]),
  );
  const dirs = new Set(['']);
  for (const p of files.keys()) {
    const parts = p.split('/');
    parts.pop();
    while (parts.length) {
      dirs.add(parts.join('/'));
      parts.pop();
    }
  }
  const tokens = new Map<string, string>(),
    watch = new Set<string>(),
    meta = new Map<string, Record<string, unknown>>(),
    bodies = new Map<string, string>();
  const settings = structuredClone(seed.settings || {}),
    appstate = structuredClone(seed.appState || {}),
    storage: Record<string, Record<string, unknown>> = {},
    secrets = new Map<string, string>();
  let plugins = structuredClone(seed.plugins || []),
    failure: { code: ErrorCode; params?: ErrorParams } | null = null,
    marketFailure: { code: ErrorCode; params?: ErrorParams } | null = null,
    fetcher:
      | ((r: NetproxyRequest) => NetproxyResponse | Promise<NetproxyResponse>)
      | null = null,
    folder = '';
  const windowActions: string[] = [];
  const updateActions: string[] = [];
  const updateAvailable = seed.update?.available ?? null;
  let updateStatus: UpdateStatus = {
    supported: true,
    currentVersion: '1.2.3',
    state: 'idle',
    ...seed.update?.status,
  } as UpdateStatus;
  const listeners = new Map<string, Set<(p: any) => void>>();
  const on = (n: string, c: (p: any) => void) => {
    if (!listeners.has(n)) listeners.set(n, new Set());
    listeners.get(n)!.add(c);
    return () => {
      listeners.get(n)?.delete(c);
    };
  };
  const emit = (n: string, p: any) =>
    listeners.get(n)?.forEach((c) => {
      c(p);
    });
  const channel =
    typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('saffron-memory-events')
      : null;
  if (channel)
    channel.onmessage = (event) => {
      emit(event.data.name, event.data.payload);
    };
  const emitAll = (name: string, payload: unknown) => {
    emit(name, payload);
    channel?.postMessage({ name, payload });
  };
  const changed = () => {
    emit('workspace:tree-changed', {});
    emit('workspace:index-changed', {});
  };
  const check = (p: string) => {
    if (!library) fail('outside_library');
    if (
      p.startsWith('/') ||
      p.includes('\\') ||
      p.split('/').some((x) => x === '.' || x === '..') ||
      /%2f|%5c/i.test(p)
    )
      fail('invalid');
  };
  const name = (n: string) => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters in filesystem names.
    if (!n.trim() || /[/\\:*?"<>|\x00-\x1f]/.test(n) || ['.', '..'].includes(n))
      fail('invalid');
    return n.trim();
  };
  const hash = (s: string) => {
    let n = 2166136261;
    for (let i = 0; i < s.length; i++)
      n = Math.imul(n ^ s.charCodeAt(i), 16777619);
    return (n >>> 0).toString(16);
  };
  function doc(p: string): Doc {
    check(p);
    if (!files.has(p)) fail('not_found');
    const raw = dec.decode(files.get(p));
    let body = raw.replace(/\r\n/g, '\n'),
      m: Record<string, unknown> = {};
    const fm = body.match(/^---\s*\n([\s\S]*?)\n(?:---|\.\.\.)\s*\n/);
    if (fm) {
      body = body.slice(fm[0].length);
      for (const line of fm[1].split('\n')) {
        const kv = line.match(/^([^:#]+):\s*(.*)$/);
        if (kv) {
          try {
            m[kv[1]] = JSON.parse(kv[2]);
          } catch {
            m[kv[1]] = kv[2];
          }
        }
      }
    }
    if (bodies.get(p) === body && meta.has(p))
      m = structuredClone(meta.get(p)!);
    if (!tokens.has(p)) tokens.set(p, `token-${++serial}`);
    return {
      path: p,
      body,
      meta: m,
      hash: hash(raw),
      rootEpoch: epoch,
      writeToken: tokens.get(p)!,
    };
  }
  function write(p: string, body: string, m: Record<string, unknown>) {
    meta.set(p, structuredClone(m));
    bodies.set(p, body);
    files.set(
      p,
      enc.encode(
        (Object.keys(m).length
          ? '---\n' +
            Object.entries(m)
              .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
              .join('\n') +
            '\n---\n'
          : '') + body,
      ),
    );
  }
  const bump = (v: string) => {
    const parts = v.split('.');
    parts[2] = String((parseInt(parts[2], 10) || 0) + 1);
    return parts.join('.');
  };
  const compareVersions = (a: string, b: string) => {
    const parse = (v: string) => {
      const m = v.match(
        /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/,
      );
      if (!m) return null;
      return { core: m.slice(1, 4).map(Number), pre: m[4]?.split('.') || [] };
    };
    const pa = parse(a);
    const pb = parse(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++)
      if (pa.core[i] !== pb.core[i]) return pa.core[i] - pb.core[i];
    if (!pa.pre.length && pb.pre.length) return 1;
    if (pa.pre.length && !pb.pre.length) return -1;
    for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
      const x = pa.pre[i];
      const y = pb.pre[i];
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      const nx = /^\d+$/.test(x) ? Number(x) : NaN;
      const ny = /^\d+$/.test(y) ? Number(y) : NaN;
      if (!Number.isNaN(nx) && !Number.isNaN(ny) && nx !== ny) return nx - ny;
      if (Number.isNaN(nx) !== Number.isNaN(ny))
        return Number.isNaN(nx) ? 1 : -1;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
  const backend: Backend & { control: MemoryControl } = {
    app: {
      openPluginWindow: async (pluginId, viewId) => ({
        pluginId,
        viewId,
        windowId: `${pluginId}/${viewId}`,
      }),
      closePluginWindow: async (windowId) => {
        const [pluginId, viewId] = windowId.split('/');
        emitAll('app:plugin-window-closed', { windowId, pluginId, viewId });
      },
      minimiseMainWindow: async () => {
        windowActions.push('minimise');
      },
      toggleMaximiseMainWindow: async () => {
        windowActions.push('toggle-maximise');
      },
      closeMainWindow: async () => {
        windowActions.push('close');
      },
      flushDone: async () => {},
      markReady: async () => {},
      consumeNotices: async () => [],
      updateStatus: async () => structuredClone(updateStatus),
      checkUpdate: async () => {
        updateActions.push('check');
        if (!updateStatus.supported) return structuredClone(updateStatus);
        if (seed.update?.error) {
          updateStatus = {
            ...updateStatus,
            state: 'error',
            error: seed.update.error,
          };
          emitAll('wails:updater:error', {
            stage: 'check',
            message: seed.update.error,
          });
          throw new Error(seed.update.error);
        }
        if (updateAvailable) {
          updateStatus = {
            ...updateStatus,
            state: 'available',
            version: updateAvailable.version,
            notes: updateAvailable.notes,
            error: undefined,
          };
          emitAll('wails:updater:update-available', updateAvailable);
        } else {
          updateStatus = {
            ...updateStatus,
            state: 'up-to-date',
            version: undefined,
            notes: undefined,
            progress: null,
            error: undefined,
          };
          emitAll('wails:updater:no-update', null);
        }
        return structuredClone(updateStatus);
      },
      downloadUpdate: async () => {
        updateActions.push('download');
        if (!updateStatus.supported || updateStatus.state !== 'available')
          throw new Error('no pending update');
        updateStatus = { ...updateStatus, state: 'downloading' };
        const progress = { written: 10, total: 10, rate: 10 };
        updateStatus.progress = progress;
        emitAll('wails:updater:download-progress', progress);
        updateStatus = {
          ...updateStatus,
          state: 'ready',
          progress: null,
        };
        emitAll('wails:updater:update-ready', {
          version: updateStatus.version,
          notes: updateStatus.notes,
        });
        return structuredClone(updateStatus);
      },
      restartUpdate: async () => {
        updateActions.push('restart');
      },
    },
    workspace: {
      open: async (p) => {
        if (!p.startsWith('/')) fail('invalid');
        if (library?.path !== p) {
          files.clear();
          dirs.clear();
          dirs.add('');
        }
        library = { path: p, name: p.split('/').pop() || p };
        epoch++;
        tokens.clear();
        watch.clear();
        changed();
        return library;
      },
      current: async () => library,
      tree: async () => {
        check('');
        const root: TreeNode = {
          path: '',
          name: library!.name,
          kind: 'dir',
          children: [],
        };
        const all = [...dirs].filter(Boolean).map((p) => ({
          path: p,
          name: p.split('/').pop()!,
          kind: 'dir' as const,
          children: [] as TreeNode[],
        }));
        for (const p of files.keys())
          if (/\.md$/i.test(p))
            all.push({
              path: p,
              name: p.split('/').pop()!.replace(/\.md$/i, ''),
              kind: 'article' as any,
              children: [],
            });
        for (const n of all) {
          const parent = n.path.split('/').slice(0, -1).join('/');
          (all.find((x) => x.path === parent) || root).children!.push(n);
        }
        const sort = (n: TreeNode) => {
          n.children?.sort(
            (a, b) =>
              (a.kind === b.kind ? 0 : a.kind === 'dir' ? -1 : 1) ||
              a.name.localeCompare(b.name, undefined, { numeric: true }),
          );
          n.children?.forEach(sort);
        };
        sort(root);
        return root;
      },
      index: async () =>
        [...files.keys()]
          .filter((p) => /\.md$/i.test(p))
          .map((p) => ({
            path: p,
            title: String(
              doc(p).meta.title || p.split('/').pop()!.slice(0, -3),
            ),
          })),
      createArticle: async (d) => {
        check(d);
        if (!dirs.has(d)) fail('not_found');
        let p = '',
          i = 1;
        do {
          p = [d, `未命名${i === 1 ? '' : ' ' + i}.md`]
            .filter(Boolean)
            .join('/');
          i++;
        } while (files.has(p));
        files.set(p, enc.encode(''));
        changed();
        return p;
      },
      createDir: async (p, n) => {
        check(p);
        const explicit = n.trim() ? name(n) : '';
        let dest = '';
        for (let i = 1; ; i++) {
          const leaf = explicit || (i === 1 ? '未命名' : `未命名 ${i}`);
          dest = [p, leaf].filter(Boolean).join('/');
          if (!dirs.has(dest) && !files.has(dest)) break;
          if (explicit) fail('already_exists');
        }
        dirs.add(dest);
        changed();
        return dest;
      },
      rename: async (p, n, u) => {
        check(p);
        let next = [...p.split('/').slice(0, -1), name(n)].join('/');
        if (files.has(p) && !next.endsWith('.md')) next += '.md';
        const orig = next;
        let i = 2;
        while (next !== p && (files.has(next) || dirs.has(next))) {
          if (!u) fail('already_exists');
          next = orig.replace(/(\.md)?$/, (_, ext) => ` ${i++}${ext || ''}`);
        }
        for (const key of [...files.keys()])
          if (key === p || key.startsWith(p + '/')) {
            const to = next + key.slice(p.length);
            files.set(to, files.get(key)!);
            files.delete(key);
            for (const map of [tokens, meta, bodies] as Map<string, any>[]) {
              if (map.has(key)) {
                map.set(to, map.get(key));
                map.delete(key);
              }
            }
            if (watch.delete(key)) watch.add(to);
            emit('document:moved', { from: key, to });
          }
        for (const key of [...dirs])
          if (key === p || key.startsWith(p + '/')) {
            dirs.delete(key);
            dirs.add(next + key.slice(p.length));
          }
        changed();
        return next;
      },
      trash: async (p) => {
        check(p);
        for (const key of [...files.keys()])
          if (key === p || key.startsWith(p + '/')) {
            files.delete(key);
            tokens.delete(key);
            emit('document:removed', { path: key });
          }
        for (const key of [...dirs])
          if (key === p || key.startsWith(p + '/')) dirs.delete(key);
        changed();
      },
      reveal: async (p) => {
        check(p);
      },
      readFile: async (p) => {
        check(p);
        if (!files.has(p)) fail('not_found');
        return files.get(p)!.slice();
      },
      writeAsset: async (p, n, data) => {
        check(p);
        const asset = `assets/${name(n)}`;
        files.set(asset, data.slice());
        return '../'.repeat(p.split('/').length - 1) + asset;
      },
    },
    document: {
      open: async (p) => {
        const d = doc(p);
        watch.add(p);
        return d;
      },
      close: async (p) => {
        watch.delete(p);
      },
      read: async (p) => doc(p),
      save: async (r: SaveRequest) => {
        if (failure) {
          const f = failure;
          failure = null;
          fail(f.code, f.params);
        }
        const d = doc(r.path);
        if (
          d.rootEpoch !== r.rootEpoch ||
          d.writeToken !== r.writeToken ||
          (r.resolve !== 'mine' && d.hash !== r.baseHash)
        )
          fail('conflict');
        const m = r.resolve === 'mine' ? { ...r.fullMeta } : { ...d.meta };
        for (const op of r.meta || [])
          if (op.op === 'set') m[op.key] = op.value;
          else delete m[op.key];
        write(r.path, r.body ?? d.body, m);
        changed();
        return { hash: doc(r.path).hash, meta: m };
      },
    },
    history: {
      list: async (p) =>
        ((doc(p).meta.saffron as any)?.publish || []).slice().reverse(),
      add: async (p, r: PublishRecord) => {
        const d = doc(p),
          m = {
            ...d.meta,
            saffron: {
              ...(d.meta.saffron as object),
              publish: [
                ...((d.meta.saffron as any)?.publish || []),
                { ...r, at: r.at || new Date().toISOString() },
              ],
            },
          };
        write(p, d.body, m);
        emit('document:meta-changed', {
          path: p,
          meta: m,
          fromHash: d.hash,
          hash: doc(p).hash,
        });
      },
    },
    settings: {
      getAll: async (s) => ({ ...settings[s] }),
      set: async (s, k, v) => {
        if (s === 'core' && k === 'update.source' && !validUpdateSource(v))
          fail('invalid');
        settings[s] ??= {};
        settings[s][k] = v;
        emit('settings:changed', { scope: s, key: k, value: v });
      },
      reset: async (s, k) => {
        delete settings[s]?.[k];
        emit('settings:changed', { scope: s, key: k, value: undefined });
      },
    },
    appstate: {
      get: async <T>(k: string) => (appstate[k] ?? null) as T | null,
      set: async (k, v) => {
        appstate[k] = structuredClone(v);
      },
    },
    plugin: {
      list: async () => structuredClone(plugins),
      setEnabled: async (i, e) => {
        const p = plugins.find((p) => p.id === i);
        if (!p) fail('not_found');
        if (p.locked && !e) fail('locked');
        p.enabled = e;
        emit('plugin:changed', { id: i });
      },
      installFromDir: async () => fail('unsupported'),
      uninstall: async (i) => {
        const p = plugins.find((p) => p.id === i);
        if (!p?.removable) fail('locked');
        plugins = plugins.filter((p) => p.id !== i);
        emit('plugin:changed', { id: i });
      },
      storageGet: async <T>(i: string, k: string) =>
        (storage[i]?.[k] ?? null) as T | null,
      storageAll: async (i) => ({ ...storage[i] }),
      storageSet: async (i, k, v) => {
        if (v === null) fail('invalid');
        storage[i] ??= {};
        storage[i][k] = structuredClone(v);
      },
      storageDelete: async (i, k) => {
        delete storage[i]?.[k];
      },
    },
    market: (() => {
      let updates: MarketUpdate[] = structuredClone(seed.market?.updates || []);
      const previews = new Map<string, PluginInfo>();
      let serial = 0;
      const notified = new Set<string>();
      const failOnce = () => {
        if (!marketFailure) return false;
        const f = marketFailure;
        marketFailure = null;
        fail(f.code, f.params);
        return true;
      };
      const entryOf = (id: string) =>
        seed.market?.catalog?.entries.find((e) => e.id === id);
      const manifestOf = (e: MarketEntry, version: string) => ({
        id: e.id,
        name: e.name,
        version,
        apiVersion: 1,
        type: e.type,
        main: e.type === 'theme' ? '' : 'main.js',
        author: e.author,
        description: e.description,
        repository: e.repository,
      });
      const withState = (): MarketCatalog => {
        const entries = (seed.market?.catalog?.entries || []).map((e) => {
          const installed = plugins.find((p) => p.id === e.id);
          const out: MarketEntry = { ...e };
          delete out.installed;
          if (!installed) {
            out.state = e.latest ? 'none' : 'incompatible';
          } else {
            out.installed = installed.version;
            out.state =
              e.latest &&
              compareVersions(e.latest.version, installed.version) > 0
                ? 'update'
                : 'installed';
          }
          return out;
        });
        return {
          entries,
          fetchedAt: seed.market?.catalog?.fetchedAt || '',
          stale: seed.market?.catalog?.stale || false,
        };
      };
      const installEntry = (id: string) => {
        const e = entryOf(id);
        if (!e) fail('not_found');
        if (!e.latest) fail('unsupported');
        const version = e.latest.version;
        const existing = plugins.find((p) => p.id === id);
        if (existing) {
          existing.version = version;
          if (existing.manifest) existing.manifest.version = version;
        } else {
          plugins.push({
            id,
            manifest: manifestOf(e, version) as PluginInfo['manifest'],
            source: 'user',
            version,
            origin: {
              kind: e.official ? 'official' : 'community',
              ref: e.repository,
            },
            enabled: true,
            removable: true,
            locked: false,
          });
        }
        updates = updates.filter((u) => u.id !== id);
        notified.delete(id);
        emit('plugin:changed', { id });
        emit('market:updates', { count: updates.length, notify: [] });
        return structuredClone(plugins.find((p) => p.id === id)!);
      };
      return {
        catalog: async (refresh) => {
          if (refresh) failOnce();
          return withState();
        },
        install: async (id) => {
          failOnce();
          return installEntry(id);
        },
        update: async (id) => {
          failOnce();
          const p = plugins.find((p) => p.id === id);
          if (!p) fail('not_found');
          if (p.origin.kind === 'folder') fail('unsupported');
          if (p.origin.kind === 'url') {
            if (
              !/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(p.origin.ref || '')
            )
              fail('unsupported');
            p.version = bump(p.version);
            if (p.manifest) p.manifest.version = p.version;
            updates = updates.filter((u) => u.id !== id);
            emit('plugin:changed', { id });
            emit('market:updates', { count: updates.length, notify: [] });
            return structuredClone(p);
          }
          return installEntry(id);
        },
        resolve: async (url) => {
          failOnce();
          if (!/^https:/.test(url)) fail('invalid', { reason: 'https' });
          const id = 'preview.plugin';
          const token = `token-${++serial}`;
          previews.set(token, {
            id,
            manifest: {
              id,
              name: 'URL 插件',
              version: '1.0.0',
              apiVersion: 1,
              type: 'feature',
              main: 'main.js',
            } as PluginInfo['manifest'],
            source: 'user',
            version: '1.0.0',
            origin: { kind: 'url', ref: url },
            enabled: true,
            removable: true,
            locked: false,
          });
          const installed = plugins.find((p) => p.id === id);
          return {
            token,
            id,
            name: 'URL 插件',
            version: '1.0.0',
            author: '',
            source: url,
            installed: installed?.version,
          };
        },
        installPreview: async (token) => {
          failOnce();
          const p = previews.get(token);
          if (!p) fail('not_found');
          previews.delete(token);
          const existing = plugins.find((x) => x.id === p.id);
          if (existing) {
            existing.version = p.version;
            existing.origin = { ...p.origin };
            if (existing.manifest) existing.manifest.version = p.version;
          } else plugins.push(p);
          updates = updates.filter((u) => u.id !== p.id);
          emit('plugin:changed', { id: p.id });
          emit('market:updates', { count: updates.length, notify: [] });
          return structuredClone(p);
        },
        discardPreview: async (token) => {
          previews.delete(token);
        },
        readme: async (id) => {
          failOnce();
          return seed.market?.readmes?.[id] || '';
        },
        checkUpdates: async () => {
          failOnce();
          const notify = updates
            .filter((u) => !notified.has(u.id + '@' + u.to))
            .map((u) => u.id);
          notify.forEach((id) => {
            const u = updates.find((x) => x.id === id);
            if (u) notified.add(u.id + '@' + u.to);
          });
          emit('market:updates', { count: updates.length, notify });
          return {
            updates: structuredClone(updates),
            checkedAt: new Date().toISOString(),
            skipped: false,
          };
        },
        updates: async () => structuredClone(updates),
      };
    })(),
    netproxy: {
      fetch: async (r) => {
        if (!fetcher) fail('network');
        return fetcher(r);
      },
    },
    platform: {
      os: async () => seed.os || 'darwin',
      secretGet: async (i, k) => secrets.get(i + '/' + k) ?? null,
      secretSet: async (i, k, v) => {
        secrets.set(i + '/' + k, v);
      },
      secretDelete: async (i, k) => {
        secrets.delete(i + '/' + k);
      },
      writeClipboard: async () => {},
      openExternal: async (u) => {
        if (!/^https?:|^mailto:/.test(u)) fail('invalid');
      },
      pickFolder: async () => folder,
      pickFiles: async () => ({ files: [], skipped: [] }),
    },
    events: { on, onUi: on, emit: emitAll },
    control: {
      windowActions: () => [...windowActions],
      writeExternal: (p, c) => {
        files.set(p, enc.encode(c));
        meta.delete(p);
        bodies.delete(p);
        if (watch.has(p))
          emit('document:external-change', { path: p, hash: doc(p).hash });
        changed();
      },
      failNextSave: (code, params) => {
        failure = { code, params };
      },
      failNextMarket: (code, params) => {
        marketFailure = { code, params };
      },
      setFetchHandler: (h) => {
        fetcher = h;
      },
      pickFolder: (p) => {
        folder = p;
      },
      updateActions: () => [...updateActions],
    },
  };
  return backend;
}
