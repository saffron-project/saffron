import type {
  Article,
  ArticleRef,
  EditorHost,
  EditorInstance,
  SaffronError,
} from '@saffron/plugin-api';
import { writable } from 'svelte/store';
import {
  type Backend,
  backend,
  type Doc,
  fail,
  type MetaOp,
  normalizeError,
} from '../bridge';

interface Tracked extends Doc {
  baseMeta: Record<string, unknown>;
  metaOps: MetaOp[];
  revision: number;
  state: 'clean' | 'dirty' | 'saving' | 'failed' | 'paused';
  retry: number;
  externalVersion: number;
  cursor?: unknown;
  saveState?: unknown;
  timer?: ReturnType<typeof setTimeout>;
  inFlight?: Promise<void>;
  isNew?: boolean;
  error?: SaffronError;
  captureFailed?: boolean;
}
export type SaveStatus =
  | { kind: 'saved' | 'saving' | 'paused' }
  | { kind: 'failed'; error: SaffronError };
export function createEditorHost(
  b: Backend,
  factory?: (host: EditorHost) => EditorInstance,
) {
  let readyResolve!: () => void;
  const ready = new Promise<void>((resolve) => {
    readyResolve = resolve;
  });
  const status = writable<SaveStatus>({ kind: 'saved' }),
    conflict = writable<{ path: string } | null>(null);
  const errors = writable<{ pluginId: string; error: Error } | null>(null),
    records = new Map<string, Tracked>();
  let active: Tracked | undefined,
    instance: EditorInstance | undefined,
    container: HTMLElement | undefined,
    renderedRecord: Tracked | undefined;
  let editorId = 'saffron.editor',
    editorIdentity = '',
    generation = 0,
    editorGeneration = 0;
  let drop: (
    files: File[],
    article: ArticleRef,
  ) => Promise<string | undefined> = async () => undefined;
  const currentListeners = new Set<(article: ArticleRef | null) => void>(),
    contentListeners = new Set<(article: Article) => void>();
  let contentTimer: ReturnType<typeof setTimeout>,
    publishedStatus: SaveStatus = { kind: 'saved' },
    publishedConflict: string | null = null;
  const report = (error: unknown) => {
    errors.set({
      pluginId: editorId,
      error: error instanceof Error ? error : normalizeError(error),
    });
  };
  function protect(editor: EditorInstance): EditorInstance {
    return new Proxy(editor, {
      get(target, key: keyof EditorInstance) {
        const method = target[key];
        return (...args: unknown[]) => {
          try {
            return (method as Function).apply(target, args);
          } catch (e) {
            report(e);
            throw e;
          }
        };
      },
    });
  }
  const fullMeta = (r: Tracked) => {
    const meta = { ...r.baseMeta };
    for (const op of r.metaOps) {
      if (op.op === 'set') meta[op.key] = op.value;
      else delete meta[op.key];
    }
    return meta;
  };
  const ref = (): ArticleRef | null =>
    active
      ? {
          path: active.path,
          title: String(
            fullMeta(active).title ||
              active.path.split('/').pop()!.replace(/\.md$/i, ''),
          ),
        }
      : null;
  const content = (): Article | null => {
    if (active) captureBody(active);
    return active
      ? { ...ref()!, meta: fullMeta(active), body: active.body }
      : null;
  };
  function emitContent() {
    if (!active || captureBody(active)) return;
    const article = { ...ref()!, meta: fullMeta(active), body: active.body };
    for (const cb of contentListeners) cb(article);
  }
  function publish() {
    const r =
      active && active.state !== 'clean'
        ? active
        : [...records.values()].find(
            (r) => r.state === 'failed' || r.state === 'paused',
          );
    const nextStatus: SaveStatus = !r
      ? { kind: 'saved' }
      : r.state === 'failed'
        ? { kind: 'failed', error: r.error! }
        : r.state === 'paused'
          ? { kind: 'paused' }
          : { kind: 'saving' };
    if (
      nextStatus.kind !== publishedStatus.kind ||
      (nextStatus.kind === 'failed' &&
        (publishedStatus.kind !== 'failed' ||
          nextStatus.error !== publishedStatus.error))
    ) {
      publishedStatus = nextStatus;
      status.set(nextStatus);
    }
    const conflictPath = active?.state === 'paused' ? active.path : null;
    if (conflictPath !== publishedConflict) {
      publishedConflict = conflictPath;
      conflict.set(conflictPath ? { path: conflictPath } : null);
    }
  }
  function schedule(r: Tracked, ms = 1000) {
    if (r.timer || r.state === 'paused') return;
    r.timer = setTimeout(() => {
      r.timer = undefined;
      void save(r).catch(() => {});
    }, ms);
  }
  function changed(r: Tracked) {
    r.revision++;
    if (r.state !== 'paused' && r.state !== 'saving') r.state = 'dirty';
    schedule(r);
    publish();
    clearTimeout(contentTimer);
    contentTimer = setTimeout(emitContent, 300);
  }
  function captureBody(r: Tracked): SaffronError | undefined {
    if (!instance || renderedRecord !== r) return;
    try {
      r.body = instance.getBody();
      r.captureFailed = false;
    } catch (e) {
      r.captureFailed = true;
      return normalizeError(e);
    }
  }
  function capture(r: Tracked) {
    if (!instance || renderedRecord !== r) return;
    captureBody(r);
    try {
      r.saveState = instance.saveState();
    } catch {
      /* reported */
    }
    try {
      r.cursor = instance.getCursor();
    } catch {
      /* reported */
    }
  }
  async function remember(r = active) {
    if (!r || active !== r || !instance || renderedRecord !== r) return;
    const path = r.path,
      cursor = instance.getCursor(),
      library = await b.workspace.current();
    if (active === r && records.get(path) === r)
      await b.appstate.set('lastArticle', {
        library: library?.path,
        path,
        cursor,
      });
  }
  async function save(r: Tracked, mine = false): Promise<void> {
    if (r.inFlight) {
      if (mine) await r.inFlight.catch(() => {});
      else await r.inFlight;
      return mine ? save(r, true) : undefined;
    }
    if (r.state === 'clean') return;
    if (r.state === 'paused' && !mine) fail('conflict');
    const captureError = captureBody(r);
    clearTimeout(r.timer);
    r.timer = undefined;
    if (captureError || r.captureFailed) {
      r.error =
        captureError ||
        r.error ||
        normalizeError(new Error('Editor serialization failed'));
      r.state = 'failed';
      schedule(r, [1000, 2000, 5000, 10000][Math.min(r.retry++, 3)]);
      publish();
      throw r.error;
    }
    const revision = r.revision,
      externalVersion = r.externalVersion,
      ops = r.metaOps.slice(),
      body = r.body,
      full = fullMeta(r);
    r.state = 'saving';
    publish();
    r.inFlight = (async () => {
      try {
        const result = await b.document.save({
          path: r.path,
          baseHash: r.hash,
          body,
          meta: ops,
          fullMeta: full,
          rootEpoch: r.rootEpoch,
          writeToken: r.writeToken,
          ...(mine ? { resolve: 'mine' as const } : {}),
        });
        if (records.get(r.path) !== r) return;
        // An external write may arrive after the backend committed but before its response.
        // Only an explicit resolution based on that event may resume saving.
        if (r.externalVersion !== externalVersion) {
          r.state = 'paused';
          return;
        }
        r.hash = result.hash;
        r.baseMeta = result.meta;
        r.meta = result.meta;
        r.retry = 0;
        r.state = r.revision === revision ? 'clean' : 'dirty';
        if (r.state === 'clean') r.metaOps = [];
        if (active === r) await remember(r);
        else if (r.state === 'clean') await b.document.close(r.path);
      } catch (e) {
        r.error = normalizeError(e);
        r.state =
          r.externalVersion !== externalVersion || r.error.code === 'conflict'
            ? 'paused'
            : 'failed';
        if (r.state === 'failed')
          schedule(r, [1000, 2000, 5000, 10000][Math.min(r.retry++, 3)]);
        throw r.error;
      } finally {
        r.inFlight = undefined;
        if (r.state === 'dirty') schedule(r, 0);
        publish();
      }
    })();
    return r.inFlight;
  }
  async function flush(path?: string) {
    const r = path ? records.get(path) : active;
    if (!r) return;
    do {
      if (r.inFlight) await r.inFlight;
      else await save(r);
    } while (r.state === 'dirty' || r.state === 'saving');
    if (r.state === 'paused') fail('conflict');
    if (r.state === 'failed') throw r.error;
  }
  async function flushAll() {
    const results = await Promise.allSettled(
      [...records.values()].map((r) => flush(r.path)),
    );
    const failure = results.find((r) => r.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }
  function load(r: Tracked) {
    if (active !== r || !instance) return;
    renderedRecord = undefined;
    try {
      instance.load(
        { path: r.path, body: r.body, meta: fullMeta(r) },
        r.saveState,
      );
      renderedRecord = r;
    } catch {
      /* protect reports the plugin error and retains the tracked document */
    }
    if (renderedRecord === r && r.cursor !== undefined)
      try {
        instance.setCursor(r.cursor);
      } catch {
        /* reported */
      }
    publish();
  }
  async function openArticle(
    path: string,
    opts: { isNew?: boolean; cursor?: unknown } = {},
  ) {
    if (active?.path === path) {
      if (opts.cursor !== undefined) {
        active.cursor = opts.cursor;
        instance?.setCursor(opts.cursor);
      }
      try {
        instance?.focus();
      } catch {
        /* reported */
      }
      return;
    }
    const request = ++generation,
      previous = active;
    if (previous) {
      await flush(previous.path).catch(() => {});
      if (request !== generation) return;
      // Capture after flushing: typing while Save was in flight belongs to the cache too.
      capture(previous);
      await remember(previous);
      if (request !== generation) return;
      if (previous.captureFailed && renderedRecord === previous) return;
    }
    if (request !== generation) return;
    let r = records.get(path);
    if (!r || r.state === 'clean') {
      const d = await b.document.open(path);
      if (request !== generation) return;
      const saved = r?.hash === d.hash ? r.saveState : undefined,
        cursor = opts.cursor ?? r?.cursor;
      r = {
        ...d,
        baseMeta: d.meta,
        metaOps: [],
        revision: 0,
        state: 'clean',
        retry: 0,
        externalVersion: 0,
        saveState: saved,
        cursor,
        isNew: opts.isNew,
      };
      records.delete(path);
      records.set(path, r);
    } else if (opts.cursor !== undefined) r.cursor = opts.cursor;
    if (previous && active === previous) capture(previous);
    active = r;
    if (previous && previous !== r && previous.state === 'clean')
      void b.document.close(previous.path).catch(report);
    load(r);
    try {
      instance?.focus();
    } catch {
      /* reported by protect */
    }
    for (const cb of currentListeners) cb(ref());
    emitContent();
    for (const [key, value] of records)
      if (records.size > 10 && value !== active && value.state === 'clean')
        records.delete(key);
  }
  async function attach(el: HTMLElement) {
    container = el;
    el.addEventListener?.('editor:error', (event) =>
      report((event as CustomEvent).detail),
    );
    try {
      await changeEditor();
    } catch (e) {
      report(e);
    } finally {
      readyResolve();
    }
  }
  async function changeEditor() {
    if (!container) return;
    const request = ++editorGeneration;
    const [settings, plugins] = await Promise.all([
      b.settings.getAll('core'),
      b.plugin.list(),
    ]);
    if (request !== editorGeneration) return;
    const editors = plugins.filter(
      (p) => p.enabled && p.manifest?.type === 'editor',
    );
    const selected =
      editors.find((p) => p.id === settings.editor) ||
      editors.find((p) => p.id === 'saffron.editor') ||
      editors[0];
    const id = selected?.id || 'saffron.editor',
      identity = id + '@' + (selected?.manifest?.version || 'builtin');
    if (instance && editorIdentity === identity) return;
    await flush().catch(() => {});
    if (request !== editorGeneration) return;
    if (active) capture(active);
    if (active?.captureFailed && renderedRecord === active) return;
    const cursor = active?.cursor;
    try {
      instance?.destroy();
    } catch {
      /* reported */
    }
    instance = undefined;
    renderedRecord = undefined;
    editorId = id;
    editorIdentity = identity;
    const host: EditorHost = {
      container,
      markDirty() {
        if (active && renderedRecord === active) changed(active);
      },
      setMeta(key, value) {
        if (!active || renderedRecord !== active) return;
        active.metaOps = active.metaOps.filter((op) => op.key !== key);
        active.metaOps.push({ op: 'set', key, value });
        changed(active);
      },
      titleCommitted(title) {
        const r = active;
        if (!r || renderedRecord !== r || !r.isNew || !title.trim()) return;
        r.isNew = false;
        const clean = title
          // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters in filesystem names.
          .replace(/[/\\:*?"<>|\x00-\x1f]/g, '-')
          .trim()
          .replace(/\.+$/, '');
        if (clean)
          void flush(r.path)
            .then(() => b.workspace.rename(r.path, clean, true))
            .catch(report);
      },
      resolveImage(value) {
        if (/^https?:|^data:/.test(value)) return value;
        const rendered = renderedRecord;
        if (!rendered) return '';
        let decoded: string;
        try {
          decoded = decodeURIComponent(value);
        } catch {
          return '';
        }
        // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters in resource references.
        if (/^[a-z0-9]+:|^[/\\]|[\x00-\x1f\\]/i.test(decoded)) return '';
        const parts = rendered.path.split('/').slice(0, -1);
        for (const part of decoded.split('/')) {
          if (part === '..') {
            if (!parts.length) return '';
            parts.pop();
          } else if (part !== '.' && part) parts.push(part);
        }
        return /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(parts.join('/'))
          ? '/library/' + parts.map(encodeURIComponent).join('/')
          : '';
      },
      async drop(files) {
        const article = active && renderedRecord === active ? ref() : null;
        if (!article) return;
        try {
          return await drop(files, article);
        } catch (e) {
          report(e);
          return undefined;
        }
      },
    };
    try {
      if (factory) instance = protect(factory(host));
      else if (
        import.meta.env.VITE_BACKEND === 'memory' &&
        id === 'saffron.editor'
      ) {
        const mod = await import('../../../plugins/editor-default/src/index');
        instance = protect(mod.createEditor(host));
      } else {
        const url = selected
          ? `/plugins/${id}/${selected.manifest!.main}?v=${selected.manifest!.version}`
          : '/plugins/saffron.editor/dist/editor.js';
        const mod = await import(/* @vite-ignore */ url);
        instance = protect(mod.createEditor(host));
      }
    } catch (e) {
      report(e);
      if (id !== 'saffron.editor') {
        editorId = 'saffron.editor';
        try {
          const url = '/plugins/saffron.editor/dist/editor.js';
          const mod = await import(/* @vite-ignore */ url);
          instance = protect(mod.createEditor(host));
        } catch (fallbackError) {
          report(fallbackError);
        }
      }
    }
    for (const r of records.values()) r.saveState = undefined;
    if (active) {
      active.cursor = cursor;
      load(active);
      try {
        instance?.focus();
      } catch {
        /* reported */
      }
    }
  }
  b.events.on('document:external-change', ({ path }) => {
    const r = records.get(path);
    if (!r) return;
    r.externalVersion++;
    if (r.state !== 'clean' || r.inFlight) {
      r.state = 'paused';
      clearTimeout(r.timer);
      r.timer = undefined;
      publish();
      return;
    }
    if (r !== active) {
      records.delete(path);
      return;
    }
    const version = r.externalVersion,
      revision = r.revision,
      rendered = instance,
      request = generation;
    const cursor = instance?.getCursor();
    void b.document
      .open(path)
      .then((d) => {
        if (records.get(path) !== r || r.externalVersion !== version) return;
        if (r.revision !== revision || r.state !== 'clean') {
          r.state = 'paused';
          publish();
          return;
        }
        if (active !== r || instance !== rendered || generation !== request)
          return;
        Object.assign(r, d, { baseMeta: d.meta, saveState: undefined, cursor });
        if (active === r && rendered === instance && request === generation) {
          load(r);
          emitContent();
        }
      })
      .catch(report);
  });
  b.events.on('document:meta-changed', (e) => {
    const r = records.get(e.path);
    if (r && r.hash === e.fromHash) {
      r.hash = e.hash;
      r.baseMeta = e.meta;
      if (r === active)
        try {
          instance?.updateMeta(fullMeta(r));
        } catch {
          /* reported */
        }
    }
  });
  b.events.on('document:moved', ({ from, to }) => {
    const r = records.get(from);
    if (r) {
      records.delete(from);
      r.path = to;
      records.set(to, r);
      for (const cb of currentListeners) cb(ref());
    }
  });
  b.events.on('document:removed', ({ path }) => {
    const r = records.get(path);
    if (!r) return;
    clearTimeout(r.timer);
    records.delete(path);
    if (active === r) {
      generation++;
      active = undefined;
      renderedRecord = undefined;
      try {
        instance?.load({ path: '', body: '', meta: {} });
      } catch {
        /* reported */
      }
      for (const cb of currentListeners) cb(null);
      publish();
    }
  });
  b.events.on('settings:changed', (e) => {
    if (e.scope === 'core' && e.key === 'editor')
      void changeEditor().catch(report);
  });
  b.events.on('plugin:changed', () => {
    void changeEditor().catch(report);
  });
  b.events.on('app:flush', () => {
    void flushAll()
      .catch(console.error)
      .finally(() => b.app.flushDone());
  });
  if (typeof window !== 'undefined')
    window.addEventListener('blur', () => {
      void flushAll().catch(() => {});
    });
  return {
    attach,
    ready,
    status,
    conflict,
    errors,
    current: ref,
    getContent: content,
    openArticle,
    flush,
    flushAll,
    async closeArticle() {
      const r = active;
      await flush(r?.path);
      if (active !== r) return;
      if (r) await b.document.close(r.path);
      generation++;
      active = undefined;
      for (const cb of currentListeners) cb(null);
      publish();
    },
    async closeLibrary() {
      if ([...records.values()].some((r) => r.state !== 'clean'))
        fail('conflict');
      generation++;
      for (const r of records.values()) {
        clearTimeout(r.timer);
        await b.document.close(r.path);
      }
      records.clear();
      active = undefined;
      renderedRecord = undefined;
      try {
        instance?.load({ path: '', body: '', meta: {} });
      } catch {
        /* reported */
      }
      for (const cb of currentListeners) cb(null);
      publish();
    },
    insertMarkdown(md: string) {
      if (!instance || !active || renderedRecord !== active) return;
      instance.insertMarkdown(md);
      changed(active);
    },
    async resolveConflict(choice: 'disk' | 'mine') {
      const r = active;
      if (!r) return;
      if (choice === 'mine') await save(r, true);
      else {
        const path = r.path,
          request = generation,
          rendered = instance,
          version = r.externalVersion;
        if (r.inFlight) await r.inFlight.catch(() => {});
        const d = await b.document.open(path);
        if (records.get(path) !== r || r.externalVersion !== version) return;
        if (active !== r || instance !== rendered || generation !== request)
          return;
        Object.assign(r, d, {
          baseMeta: d.meta,
          metaOps: [],
          revision: 0,
          state: 'clean',
          saveState: undefined,
        });
        if (active === r && generation === request && instance === rendered) {
          load(r);
          emitContent();
        }
      }
      publish();
    },
    setDropHandler(fn: typeof drop) {
      drop = fn;
    },
    onDidChangeCurrent(cb: (a: ArticleRef | null) => void) {
      currentListeners.add(cb);
      return () => {
        currentListeners.delete(cb);
      };
    },
    onDidChangeContent(cb: (a: Article) => void) {
      contentListeners.add(cb);
      return () => {
        contentListeners.delete(cb);
      };
    },
  };
}
export const editorHost = createEditorHost(backend);
export const {
  openArticle,
  closeArticle,
  closeLibrary,
  current,
  getContent,
  flush,
  flushAll,
  insertMarkdown,
  status,
  conflict,
  resolveConflict,
  errors,
  setDropHandler,
  onDidChangeCurrent,
  onDidChangeContent,
} = editorHost;
