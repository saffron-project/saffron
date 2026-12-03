import { type PluginContext, SaffronError } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { apiUrl, createWordPress, normalizeSite } from './main.js';

const account = {
  id: 'me@example.com',
  site: 'https://example.com',
  username: 'me',
  prettyLinks: true,
};
function fixture() {
  const store = new Map<string, any>([['accounts', [account]]]);
  const history: any[] = [];
  const fetch = vi.fn(async (url: string, init: any) => ({
    status: 200,
    headers: {},
    body: url.includes('/media')
      ? { id: 8, source_url: 'https://example.com/media.png' }
      : url.includes('/categories') || url.includes('/tags')
        ? []
        : { id: 9, link: 'https://example.com/post' },
  }));
  const add = vi.fn(async (_path: string, r: any) => {
    history.unshift(r);
  });
  const ctx = {
    storage: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: any) => {
        store.set(k, v);
      },
      delete: async (k: string) => {
        store.delete(k);
      },
    },
    secrets: { get: async () => 'pw' },
    net: { fetch },
    publishHistory: { list: async () => history, add },
    workspace: {
      resolve: (_p: string, url: string) =>
        url.startsWith('https:') ? null : url,
      readFile: async () => new Uint8Array([1, 2, 3]),
    },
    publish: { notifyAccountsChanged: vi.fn() },
  } as unknown as PluginContext;
  return { wp: createWordPress(ctx), store, fetch, add, history };
}
const req = {
  article: {
    path: 'a.md',
    title: 'Title',
    body: '![a](a.png) ![b][ref]\n\n[ref]: a.png',
    meta: {},
  },
  account: { id: account.id, label: 'me' },
  options: { status: 'publish' },
};
it('normalizes sites and constructs both REST modes', () => {
  expect(normalizeSite('example.com/blog/')).toBe('https://example.com/blog');
  expect(
    apiUrl({ ...account, prettyLinks: false }, 'users/me', { context: 'edit' }),
  ).toBe('https://example.com/?rest_route=/wp/v2/users/me&context=edit');
  expect(() => normalizeSite('ftp://host')).toThrow();
});
it('uploads content once and updates the matching historical post', async () => {
  const f = fixture();
  await f.wp.publish(req, () => {});
  await f.wp.publish(req, () => {});
  expect(f.fetch.mock.calls.filter(([u]) => u.endsWith('/media'))).toHaveLength(
    1,
  );
  expect(f.fetch.mock.calls.some(([u]) => u.endsWith('/posts/9'))).toBe(true);
  expect(req.article.body).toContain('a.png');
});
it('compensates failed history writes before any further remote operation', async () => {
  const f = fixture();
  f.add.mockRejectedValueOnce(new SaffronError('io', 'disk'));
  await expect(f.wp.publish(req, () => {})).rejects.toThrow('已发布成功');
  expect(f.store.has('pending:a.md:' + account.id)).toBe(true);
  await f.wp.publish(req, () => {});
  expect(f.history).toHaveLength(2);
  expect(f.fetch.mock.calls.filter(([u]) => u.endsWith('/posts'))).toHaveLength(
    1,
  );
  expect(f.store.has('pending:a.md:' + account.id)).toBe(false);
});
it('aborts compensation failure without creating remote objects', async () => {
  const f = fixture();
  f.store.set('pending:a.md:' + account.id, {
    platform: 'wordpress',
    account: account.id,
    id: '10',
    url: 'url',
    at: '2026-01-01T00:00:00Z',
  });
  f.add.mockRejectedValue(new Error('disk'));
  await expect(f.wp.publish(req, () => {})).rejects.toThrow('disk');
  expect(f.fetch).not.toHaveBeenCalled();
});
it('recreates a deleted post and uses a backend URL for drafts', async () => {
  const f = fixture();
  f.history.push({
    platform: 'wordpress',
    account: account.id,
    id: '22',
    url: 'old',
  });
  f.fetch.mockImplementation(async (url: string) =>
    url.endsWith('/posts/22')
      ? { status: 404, headers: {}, body: { message: 'gone' } }
      : {
          status: 200,
          headers: {},
          body: { id: 23, link: 'https://example.com/new' },
        },
  );
  const result = await f.wp.publish(
    {
      ...req,
      article: { ...req.article, body: '' },
      options: { status: 'draft' },
    },
    () => {},
  );
  expect(result.url).toBe(
    'https://example.com/wp-admin/post.php?post=23&action=edit',
  );
  expect(f.history[0]).toMatchObject({
    id: '23',
    status: '草稿',
    account: account.id,
  });
});
it('falls back to plain permalinks and requires upload permission', async () => {
  const f = fixture();
  f.fetch.mockImplementation(async (url: string) => {
    if (url.endsWith('/wp-json/'))
      return { status: 404, headers: {}, body: 'not JSON' };
    if (url.includes('users/me'))
      return {
        status: 200,
        headers: {},
        body: { capabilities: { publish_posts: true, upload_files: false } },
      };
    return {
      status: 200,
      headers: {},
      body: { authentication: { 'application-passwords': {} } },
    };
  });
  await expect(f.wp.verify('example.com', 'me', 'pw')).rejects.toThrow(
    '不能上传图片',
  );
  expect(
    f.fetch.mock.calls.some(([url]) =>
      url.includes('rest_route=/wp/v2/users/me'),
    ),
  ).toBe(true);
});
it('matches terms case-insensitively across pages and creates missing tags', async () => {
  const f = fixture();
  const page1 = Array.from({ length: 100 }, (_, i) => ({
    id: i,
    name: 'other' + i,
  }));
  f.fetch.mockImplementation(async (url: string, init: any) => {
    if (url.includes('/categories'))
      return {
        status: 200,
        headers: { 'x-wp-totalpages': '2' },
        body: url.includes('page=2') ? [{ id: 500, name: 'WRITING' }] : page1,
      };
    if (url.includes('/tags'))
      return {
        status: 200,
        headers: {},
        body: init.method === 'POST' ? { id: 600, name: 'new' } : [],
      };
    return {
      status: 200,
      headers: {},
      body: { id: 9, link: 'https://example.com/post' },
    };
  });
  await f.wp.publish(
    {
      ...req,
      article: {
        ...req.article,
        body: 'text',
        meta: { categories: 'writing', tags: ['new'] },
      },
    },
    () => {},
  );
  const post = f.fetch.mock.calls.find(([url]) => url.endsWith('/posts'))!;
  expect(JSON.parse(post[1].body)).toMatchObject({
    categories: [500],
    tags: [600],
  });
  expect(
    f.fetch.mock.calls.filter(
      ([url, init]) => url.includes('/categories') && init.method === 'POST',
    ),
  ).toHaveLength(0);
});
it('does not use another account or article history for updates', async () => {
  const f = fixture();
  f.history.push({
    platform: 'wordpress',
    account: 'other@example.com',
    id: '77',
    url: 'other',
  });
  await f.wp.publish(
    { ...req, article: { ...req.article, body: '' } },
    () => {},
  );
  expect(f.fetch.mock.calls.some(([url]) => url.endsWith('/posts/77'))).toBe(
    false,
  );
  expect(f.fetch.mock.calls.some(([url]) => url.endsWith('/posts'))).toBe(true);
});
it('a queued account dialog does not invalidate the active account form', async () => {
  const dialogs: any[] = [];
  const releases: Function[] = [];
  const set = vi.fn(async () => {});
  const store = new Map<string, any>();
  const ctx = {
    storage: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: any) => store.set(k, v),
    },
    secrets: { set },
    net: {
      fetch: async (url: string) => ({
        status: 200,
        headers: {},
        body: url.includes('users/me')
          ? { capabilities: { publish_posts: true, upload_files: true } }
          : { authentication: { 'application-passwords': {} } },
      }),
    },
    publish: { notifyAccountsChanged() {} },
    ui: {
      setView() {},
      showDialog: (spec: any) => {
        dialogs.push(spec);
        return new Promise((resolve) => releases.push(resolve));
      },
      closeDialog: vi.fn(),
      updateDialog: vi.fn(),
    },
  } as unknown as PluginContext;
  const wp = createWordPress(ctx);
  const first = wp.addAccount();
  const second = wp.addAccount();
  await dialogs[0].onBusyClick({
    site: 'first.test',
    username: 'me',
    password: 'secret',
  });
  expect(set).toHaveBeenCalledTimes(1);
  expect(ctx.ui.closeDialog).toHaveBeenCalledTimes(1);
  releases[0]({ button: 'save', values: {} });
  releases[1]({ button: 'cancel', values: {} });
  expect((await first)?.id).toBe('me@first.test');
  expect(await second).toBeNull();
});
