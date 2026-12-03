import type {
  FetchInit,
  PluginContext,
  PublishRecord,
} from '@saffron/plugin-api';
import { expect, it } from 'vitest';
import { createWordPress } from '../../plugins/wordpress/main.js';

it.runIf(!!process.env.SAFFRON_WORDPRESS_URL)(
  'publishes real images, terms, drafts and updates through WordPress REST',
  async () => {
    const site = process.env.SAFFRON_WORDPRESS_URL!,
      password = process.env.SAFFRON_WORDPRESS_PASSWORD!;
    const storage = new Map<string, unknown>(),
      history: PublishRecord[] = [];
    let mediaRequests = 0;
    const ctx = {
      storage: {
        get: async (k: string) => storage.get(k),
        set: async (k: string, v: unknown) => {
          storage.set(k, v);
        },
        delete: async (k: string) => {
          storage.delete(k);
        },
      },
      secrets: { get: async () => password },
      publish: { notifyAccountsChanged() {} },
      publishHistory: {
        list: async () => history,
        add: async (_path: string, r: PublishRecord) => {
          history.unshift(r);
        },
      },
      workspace: {
        resolve: (_p: string, u: string) => (u.startsWith('https:') ? null : u),
        readFile: async () =>
          new Uint8Array(
            Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZAAAAABJRU5ErkJggg==',
              'base64',
            ),
          ),
      },
      net: {
        async fetch(url: string, init: FetchInit = {}) {
          if (url.includes('/media')) mediaRequests++;
          let body: any = init.body;
          const headers = { ...init.headers };
          if (body && typeof body === 'object' && 'multipart' in body) {
            const form = new FormData();
            for (const p of body.multipart)
              form.append(
                p.name,
                new Blob([p.data], { type: p.contentType ?? 'image/png' }),
                p.fileName,
              );
            body = form;
          }
          const response = await fetch(url, {
            method: init.method,
            headers,
            body,
          });
          return {
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: await response.text(),
          };
        },
      },
    } as unknown as PluginContext;
    const wp = createWordPress(ctx);
    const account = await wp.verify(site, 'author', password);
    storage.set('accounts', [account]);
    expect(account.prettyLinks).toBe(process.env.PRETTY_LINKS === '1');
    const suffix = Date.now();
    const article = {
      path: `contract-${suffix}.md`,
      title: '契约测试',
      meta: { categories: [`分类${suffix}`], tags: [`标签${suffix}`] },
      body: '# 正文\n\n**粗体**\n\n![直接](pixel.png) ![引用][p]\n\n[p]: pixel.png',
    };
    await wp.publish(
      {
        article,
        account: { id: account.id, label: 'author' },
        options: { status: 'draft' },
      },
      () => {},
    );
    const id = history[0].id;
    expect(history[0].url).toContain('wp-admin/post.php');
    await wp.publish(
      {
        article,
        account: { id: account.id, label: 'author' },
        options: { status: 'publish' },
      },
      () => {},
    );
    expect(history[0].id).toBe(id);
    expect(history[0].status).toBe('公开');
    expect(mediaRequests).toBe(1);
    const page = await fetch(history[0].url);
    expect(page.ok).toBe(true);
    const html = await page.text();
    expect(html).toContain('粗体');
    expect(html).not.toContain('src="pixel.png"');
  },
  120000,
);
