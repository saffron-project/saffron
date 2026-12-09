import type { EditorHost } from '@saffron/plugin-api';
import { get } from 'svelte/store';
import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryBackend } from '../src/bridge/memory';
import { createEditorHost } from '../src/editor-host';

afterEach(() => vi.useRealTimers());
function setup() {
  const b = createMemoryBackend({
    library: {
      path: '/writing',
      files: { 'a.md': 'original', 'b.md': 'second' },
    },
  });
  let callbacks: EditorHost,
    body = '',
    bodyReads = 0;
  const h = createEditorHost(b, (host) => {
    callbacks = host;
    return {
      load(d) {
        body = d.body;
      },
      getBody: () => {
        bodyReads++;
        return body;
      },
      updateMeta() {},
      insertMarkdown(md) {
        body += md;
      },
      saveState: () => ({ body }),
      getCursor: () => null,
      setCursor() {},
      focus() {},
      destroy() {},
    };
  });
  return {
    b,
    h,
    bodyReads: () => bodyReads,
    async init() {
      await h.attach({} as HTMLElement);
      await h.openArticle('a.md');
    },
    edit(text: string) {
      body = text;
      callbacks.markDirty();
    },
  };
}
it('does not save untouched content and saves continuously after one second', async () => {
  vi.useFakeTimers();
  const { b, h, init, edit } = setup();
  const save = vi.spyOn(b.document, 'save');
  await init();
  await vi.advanceTimersByTimeAsync(2000);
  expect(save).not.toHaveBeenCalled();
  edit('changed');
  await vi.advanceTimersByTimeAsync(1000);
  expect((await b.document.read('a.md')).body).toBe('changed');
  expect(get(h.status).kind).toBe('saved');
});
it('defers body serialization out of the key input path', async () => {
  vi.useFakeTimers();
  const { b, init, edit, bodyReads } = setup();
  await init();
  const before = bodyReads();
  edit('changed');
  expect(bodyReads()).toBe(before);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await b.document.read('a.md')).body).toBe('changed');
  expect(bodyReads()).toBeGreaterThan(before);
});
it('pauses on external edits, refuses flush, and resolves both choices', async () => {
  vi.useFakeTimers();
  const { b, h, init, edit } = setup();
  await init();
  edit('mine');
  b.control.writeExternal('a.md', 'disk');
  await vi.advanceTimersByTimeAsync(4000);
  expect(get(h.conflict)).toEqual({ path: 'a.md' });
  await expect(h.flush()).rejects.toMatchObject({ code: 'conflict' });
  await h.resolveConflict('mine');
  expect((await b.document.read('a.md')).body).toBe('mine');
  edit('discard');
  b.control.writeExternal('a.md', 'disk again');
  await h.resolveConflict('disk');
  expect(h.getContent()?.body).toBe('disk again');
});
it('retries background failures and preserves their content', async () => {
  vi.useFakeTimers();
  const { b, h, init, edit } = setup();
  await init();
  edit('retained');
  b.control.failNextSave('io');
  await h.openArticle('b.md');
  await vi.advanceTimersByTimeAsync(1000);
  expect((await b.document.read('a.md')).body).toBe('retained');
  await h.openArticle('a.md');
  expect(h.getContent()?.body).toBe('retained');
});
it('flushAll attempts remaining documents after one conflicts', async () => {
  vi.useFakeTimers();
  const { b, h, init, edit } = setup();
  await init();
  edit('mine');
  b.control.writeExternal('a.md', 'disk');
  await h.openArticle('b.md');
  edit('second edit');
  await expect(h.flushAll()).rejects.toMatchObject({ code: 'conflict' });
  expect((await b.document.read('b.md')).body).toBe('second edit');
});
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
it('captures undo state after typing during an in-flight save', async () => {
  vi.useFakeTimers();
  const b = createMemoryBackend({
    library: {
      path: '/writing',
      files: { 'a.md': 'original', 'b.md': 'second' },
    },
  });
  let cb!: EditorHost,
    body = '';
  const h = createEditorHost(b, (host) => {
    cb = host;
    return {
      load(d, state) {
        body = (state as { body?: string })?.body ?? d.body;
      },
      getBody: () => body,
      saveState: () => ({ body }),
      getCursor: () => null,
      setCursor() {},
      focus() {},
      updateMeta() {},
      insertMarkdown() {},
      destroy() {},
    };
  });
  await h.attach({} as HTMLElement);
  await h.openArticle('a.md');
  body = 'first';
  cb.markDirty();
  const release = deferred<void>(),
    original = b.document.save;
  let first = true;
  b.document.save = async (req) => {
    if (first) {
      first = false;
      await release.promise;
    }
    return original(req);
  };
  const switching = h.openArticle('b.md');
  await Promise.resolve();
  body = 'latest';
  cb.markDirty();
  release.resolve();
  await switching;
  await h.openArticle('a.md');
  expect(body).toBe('latest');
  expect(h.getContent()?.body).toBe('latest');
});
it('retains a conflict arriving after commit and before the save response', async () => {
  vi.useFakeTimers();
  const { b, h, init, edit } = setup();
  await init();
  const original = b.document.save,
    release = deferred<void>(),
    committed = deferred<void>();
  b.document.save = async (req) => {
    const result = await original(req);
    committed.resolve();
    await release.promise;
    return result;
  };
  edit('mine');
  const saving = h.flush();
  await committed.promise;
  b.control.writeExternal('a.md', 'new external');
  release.resolve();
  await expect(saving).rejects.toMatchObject({ code: 'conflict' });
  expect(get(h.conflict)).toEqual({ path: 'a.md' });
  expect((await b.document.read('a.md')).body).toBe('new external');
});
for (const mode of ['disk', 'external'] as const)
  it(`ignores a stale ${mode} load when another article is active`, async () => {
    vi.useFakeTimers();
    const { b, h, init, edit } = setup();
    await init();
    const original = b.document.open,
      release = deferred<void>(),
      started = deferred<void>();
    if (mode === 'disk') {
      edit('mine');
      b.control.writeExternal('a.md', 'disk');
    }
    b.document.open = async (path) => {
      const result = await original(path);
      if (path === 'a.md') {
        started.resolve();
        await release.promise;
      }
      return result;
    };
    const loading =
      mode === 'disk'
        ? h.resolveConflict('disk')
        : Promise.resolve(b.control.writeExternal('a.md', 'external'));
    await started.promise;
    await h.openArticle('b.md');
    release.resolve();
    await loading;
    await Promise.resolve();
    expect(h.current()?.path).toBe('b.md');
    expect(h.getContent()?.body).toBe('second');
  });

it('does not save a stale body when serialization fails during save', async () => {
  vi.useFakeTimers();
  const b = createMemoryBackend({
    library: { path: '/writing', files: { 'a.md': 'original' } },
  });
  let callback!: EditorHost,
    body = '',
    failBody = false;
  const h = createEditorHost(b, (host) => {
    callback = host;
    return {
      load(d) {
        body = d.body;
      },
      getBody() {
        if (failBody) throw Error('getBody failed');
        return body;
      },
      saveState: () => null,
      getCursor: () => null,
      setCursor() {},
      focus() {},
      updateMeta() {},
      insertMarkdown() {},
      destroy() {},
    };
  });
  await h.attach({} as HTMLElement);
  await h.openArticle('a.md');
  body = 'changed';
  callback.markDirty();
  failBody = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect((await b.document.read('a.md')).body).toBe('original');
  expect(get(h.status).kind).toBe('failed');
  failBody = false;
  await vi.advanceTimersByTimeAsync(1000);
  expect((await b.document.read('a.md')).body).toBe('changed');
  expect(get(h.status).kind).toBe('saved');
});

it('keeps uncaptured content editable until serialization recovers', async () => {
  vi.useFakeTimers();
  const b = createMemoryBackend({
    library: {
      path: '/writing',
      files: { 'a.md': 'original', 'b.md': 'second' },
    },
  });
  let callback!: EditorHost,
    body = '',
    failBody = false;
  const h = createEditorHost(b, (host) => {
    callback = host;
    return {
      load(d) {
        body = d.body;
      },
      getBody() {
        if (failBody) throw Error('getBody failed');
        return body;
      },
      saveState: () => null,
      getCursor: () => null,
      setCursor() {},
      focus() {},
      updateMeta() {},
      insertMarkdown() {},
      destroy() {},
    };
  });
  await h.attach({} as HTMLElement);
  await h.openArticle('a.md');
  body = 'partial';
  callback.markDirty();
  await vi.advanceTimersByTimeAsync(300);
  body = 'latest';
  callback.markDirty();
  failBody = true;
  await h.openArticle('b.md');
  expect(h.current()?.path).toBe('a.md');
  await vi.advanceTimersByTimeAsync(5000);
  expect((await b.document.read('a.md')).body).toBe('original');
  expect(get(h.status).kind).toBe('failed');
  failBody = false;
  await h.flush();
  expect((await b.document.read('a.md')).body).toBe('latest');
  expect(get(h.status).kind).toBe('saved');
  await h.openArticle('b.md');
  expect(h.current()?.path).toBe('b.md');
});

it('does not attribute stale editor content to an article that failed to load', async () => {
  vi.useFakeTimers();
  const b = createMemoryBackend({
    library: {
      path: '/writing',
      files: { 'a.md': 'original', 'b.md': 'second' },
    },
  });
  let callback!: EditorHost,
    body = '';
  const h = createEditorHost(b, (host) => {
    callback = host;
    return {
      load(d) {
        if (d.path === 'b.md') throw Error('load failed');
        body = d.body;
      },
      getBody: () => body,
      saveState: () => null,
      getCursor: () => null,
      setCursor() {},
      focus() {},
      updateMeta() {},
      insertMarkdown() {},
      destroy() {},
    };
  });
  const notified: string[] = [];
  h.onDidChangeContent((article) =>
    notified.push(`${article.path}:${article.body}`),
  );
  await h.attach({} as HTMLElement);
  await h.openArticle('a.md');
  await h.openArticle('b.md');
  expect(get(h.errors)?.error.message).toBe('load failed');
  expect(h.current()?.path).toBe('b.md');
  expect(h.getContent()?.body).toBe('second');
  expect(notified.at(-1)).toBe('b.md:second');
  body = 'stale editor content';
  callback.markDirty();
  callback.setMeta('title', 'wrong title');
  expect(h.getContent()?.meta.title).not.toBe('wrong title');
  await vi.advanceTimersByTimeAsync(2000);
  expect((await b.document.read('b.md')).body).toBe('second');
});

it('does not recapture the prior rendering when reloading that article fails', async () => {
  const b = createMemoryBackend({
    library: { path: '/writing', files: { 'a.md': 'original' } },
  });
  let body = '',
    loads = 0;
  const h = createEditorHost(b, () => ({
    load(d) {
      loads++;
      if (loads === 2) throw Error('reload failed');
      body = d.body;
    },
    getBody: () => body,
    saveState: () => null,
    getCursor: () => null,
    setCursor() {},
    focus() {},
    updateMeta() {},
    insertMarkdown() {},
    destroy() {},
  }));
  await h.attach({} as HTMLElement);
  await h.openArticle('a.md');
  b.control.writeExternal('a.md', 'external');
  await vi.waitFor(() =>
    expect(get(h.errors)?.error.message).toBe('reload failed'),
  );
  expect(h.getContent()?.body).toBe('external');
});

it('settles ready and reports failed factories and runtime methods', async () => {
  const b = createMemoryBackend();
  const broken = createEditorHost(b, () => {
    throw Error('activate failed');
  });
  await broken.attach({} as HTMLElement);
  await broken.ready;
  expect(get(broken.errors)?.error.message).toBe('activate failed');
  const { h, init } = setup();
  await init();
  expect(get(h.errors)).toBeNull();
});
it('restores a startup cursor after the editor attaches', async () => {
  const b = createMemoryBackend({
    library: { path: '/writing', files: { 'a.md': 'abcdef' } },
  });
  let cursor: unknown;
  const h = createEditorHost(b, () => ({
    load() {},
    getBody: () => 'abcdef',
    saveState: () => null,
    getCursor: () => cursor,
    setCursor(value) {
      cursor = value;
    },
    focus() {},
    updateMeta() {},
    insertMarkdown() {},
    destroy() {},
  }));
  await h.openArticle('a.md', { cursor: { anchor: 2, head: 5 } });
  await h.attach({} as HTMLElement);
  expect(cursor).toEqual({ anchor: 2, head: 5 });
});
it('attributes runtime getBody failures to the editor without losing the last tracked body', async () => {
  const b = createMemoryBackend({
    library: { path: '/writing', files: { 'a.md': 'original' } },
  });
  let callback!: EditorHost;
  const h = createEditorHost(b, (host) => {
    callback = host;
    return {
      load() {},
      getBody() {
        throw Error('getBody failed');
      },
      saveState: () => null,
      getCursor: () => null,
      setCursor() {},
      focus() {},
      updateMeta() {},
      insertMarkdown() {},
      destroy() {},
    };
  });
  await h.attach({} as HTMLElement);
  await h.openArticle('a.md');
  callback.markDirty();
  expect(get(h.errors)).toMatchObject({
    pluginId: 'saffron.editor',
    error: { message: 'getBody failed' },
  });
  expect(h.getContent()?.body).toBe('original');
});
