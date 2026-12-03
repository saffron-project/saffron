import { images, parse, toHtml } from '@saffron/markdown';
import {
  type Account,
  definePlugin,
  type FetchInit,
  type PluginContext,
  type PublishRecord,
  type PublishRequest,
  SaffronError,
  type ViewNode,
} from '@saffron/plugin-api';
import { messages } from '../_shared/messages.js';
export interface WordPressAccount {
  id: string;
  site: string;
  username: string;
  prettyLinks: boolean;
}
export function normalizeSite(input: string): string {
  try {
    const u = new URL(
      /^[a-z]+:\/\//i.test(input.trim())
        ? input.trim()
        : `https://${input.trim()}`,
    );
    if (
      !['https:', 'http:'].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash
    )
      throw 0;
    return u.href.replace(/\/+$/, '');
  } catch {
    throw new SaffronError('invalid', messages.invalidSite);
  }
}
export function apiUrl(
  a: WordPressAccount,
  route: string,
  query: Record<string, string> = {},
): string {
  const q = new URLSearchParams(query).toString();
  return a.prettyLinks
    ? `${a.site}/wp-json/wp/v2/${route}${q ? '?' + q : ''}`
    : `${a.site}/?rest_route=/wp/v2/${route}${q ? '&' + q : ''}`;
}
function auth(username: string, password: string) {
  const bytes = new TextEncoder().encode(username + ':' + password);
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return 'Basic ' + btoa(text);
}
function display(a: WordPressAccount): Account {
  return {
    id: a.id,
    label: `${a.username} · ${a.site.replace(/^https?:\/\//, '')}`,
  };
}
const failure = (code: string, message: string, detail?: string) =>
  new SaffronError(code as any, message, detail);
export function createWordPress(ctx: PluginContext) {
  const accounts = async () =>
    (await ctx.storage.get<WordPressAccount[]>('accounts')) ?? [];
  async function fetchJson(url: string, init: FetchInit = {}) {
    try {
      const response = await ctx.net.fetch(url, {
        ...init,
        responseType: 'text',
      });
      if (typeof response.body === 'string') {
        try {
          response.body = JSON.parse(response.body);
        } catch {
          response.body = undefined;
        }
      }
      return response;
    } catch (e) {
      const err = e as SaffronError;
      if (err.code === 'network')
        throw failure('network', messages.networkUnavailable, err.message);
      if (err.code === 'timeout')
        throw failure('timeout', messages.requestTimeout, err.message);
      throw e;
    }
  }
  async function request(
    a: WordPressAccount,
    password: string,
    route: string,
    init: FetchInit = {},
    query: Record<string, string> = {},
  ) {
    const r = await fetchJson(apiUrl(a, route, query), {
      ...init,
      headers: { Authorization: auth(a.username, password), ...init.headers },
    });
    if (r.status < 200 || r.status >= 300) {
      const message =
        r.status === 401
          ? messages.invalidPassword
          : r.status === 403
            ? route === 'media'
              ? messages.cannotUpload
              : messages.noPermission
            : messages.wordpressResponse(
                r.status,
                (r.body as any)?.message ? '：' + (r.body as any).message : '',
              );
      throw new SaffronError(
        r.status === 404 ? 'not_found' : 'network',
        message,
        undefined,
        { status: r.status },
      );
    }
    return r;
  }
  async function verify(
    siteInput: string,
    username: string,
    password: string,
  ): Promise<WordPressAccount> {
    const site = normalizeSite(siteInput);
    username = username.trim();
    if (!username || !password)
      throw failure('invalid', messages.enterCredentials);
    let prettyLinks = true;
    let root: Awaited<ReturnType<typeof fetchJson>> | undefined;
    try {
      root = await fetchJson(site + '/wp-json/');
    } catch (e) {
      if ((e as SaffronError).code !== 'invalid') throw e;
    }
    if (
      !root ||
      root.status === 404 ||
      typeof root.body !== 'object' ||
      root.body === null
    ) {
      prettyLinks = false;
      root = await fetchJson(site + '/?rest_route=/');
    }
    if (
      root.status < 200 ||
      root.status >= 300 ||
      !root.body ||
      typeof root.body !== 'object'
    )
      throw failure('invalid', messages.apiNotFound);
    if (!(root.body as any).authentication?.['application-passwords'])
      throw failure('unsupported', messages.applicationPasswordsRequired);
    const a = {
      id: `${username}@${site.replace(/^https?:\/\//, '')}`,
      site,
      username,
      prettyLinks,
    };
    let user: Awaited<ReturnType<typeof request>>;
    try {
      user = await request(a, password, 'users/me', {}, { context: 'edit' });
    } catch (e) {
      if ((e as SaffronError).params?.status === 401)
        throw failure('invalid', messages.invalidCredentials);
      throw e;
    }
    const caps = (user.body as any)?.capabilities;
    if (!caps?.publish_posts) throw failure('invalid', messages.cannotPublish);
    if (!caps?.upload_files)
      throw failure('invalid', messages.uploadRoleRequired);
    return a;
  }
  async function settings() {
    ctx.ui.setView('settings', {
      type: 'stack',
      gap: 15,
      children: [
        {
          type: 'list',
          items: (await accounts()).map((a) => ({
            key: a.id,
            node: {
              type: 'row',
              justify: 'between',
              children: [
                { type: 'text', text: display(a).label },
                {
                  type: 'button',
                  id: 'delete:' + a.id,
                  label: messages.deleteAccount,
                  variant: 'text',
                },
              ],
            },
          })),
        },
        { type: 'button', id: 'add', label: messages.addAccount },
      ],
    });
  }
  async function addAccount(opts?: {
    windowId?: string;
  }): Promise<Account | null> {
    let alive = true;
    let saved: Account | null = null;
    let busy = false;
    const view = (
      values: Record<string, unknown> = {},
      error?: string,
    ): ViewNode => ({
      type: 'stack',
      gap: 15,
      children: [
        {
          type: 'input',
          id: 'site',
          label: messages.site,
          value: String(values.site ?? ''),
        },
        {
          type: 'input',
          id: 'username',
          label: messages.username,
          value: String(values.username ?? ''),
        },
        {
          type: 'input',
          id: 'password',
          label: messages.applicationPassword,
          secret: true,
          value: String(values.password ?? ''),
        },
        ...(error ? [{ type: 'error', text: error } as ViewNode] : []),
      ],
    });
    try {
      await ctx.ui.showDialog(
        {
          title: messages.addWordPressAccount,
          view: view(),
          buttons: [
            { id: 'cancel', label: messages.cancel },
            { id: 'save', label: messages.verifyAndSave, variant: 'primary' },
          ],
          busyButton: 'save',
          onBusyClick: async (values) => {
            if (busy) return;
            busy = true;
            try {
              const a = await verify(
                String(values.site ?? ''),
                String(values.username ?? ''),
                String(values.password ?? ''),
              );
              if (!alive) return;
              try {
                await ctx.secrets.set(
                  'password:' + a.id,
                  String(values.password),
                );
              } catch (e) {
                if ((e as SaffronError).code === 'unsupported')
                  throw failure('unsupported', messages.keyringUnavailable);
                throw e;
              }
              if (!alive) return;
              const list = await accounts();
              if (!alive) return;
              await ctx.storage.set('accounts', [
                ...list.filter((x) => x.id !== a.id),
                a,
              ]);
              saved = display(a);
              ctx.publish.notifyAccountsChanged('wordpress');
              await settings();
              if (alive) ctx.ui.closeDialog({ button: 'save', values: {} });
            } catch (e) {
              if (alive)
                ctx.ui.updateDialog(view(values, (e as Error).message));
            } finally {
              busy = false;
            }
          },
        },
        opts,
      );
      return saved;
    } finally {
      alive = false;
    }
  }
  async function terms(
    a: WordPressAccount,
    password: string,
    kind: 'categories' | 'tags',
    value: unknown,
  ) {
    const names =
      typeof value === 'string'
        ? [value]
        : Array.isArray(value)
          ? value.filter((v): v is string => typeof v === 'string')
          : [];
    const ids: number[] = [];
    for (const name of names) {
      let found: any;
      for (let page = 1; page <= 5; page++) {
        const r = await request(
          a,
          password,
          kind,
          {},
          {
            context: 'view',
            per_page: '100',
            search: name,
            page: String(page),
          },
        );
        const list = r.body as any[];
        found = list.find(
          (t) =>
            String(t.name).toLocaleLowerCase() === name.toLocaleLowerCase(),
        );
        if (
          found ||
          list.length < 100 ||
          Number(r.headers['x-wp-totalpages'] ?? 5) <= page
        )
          break;
      }
      if (!found) {
        try {
          found = (
            await request(a, password, kind, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name }),
            })
          ).body;
        } catch (e) {
          if ((e as SaffronError).params?.status === 403)
            throw failure(
              'invalid',
              messages.cannotCreateTerm(
                kind === 'categories' ? messages.category : messages.tag,
                name,
              ),
            );
          throw e;
        }
      }
      ids.push(found.id);
    }
    return ids;
  }
  async function publish(
    { article, account, options }: PublishRequest,
    progress: (text: string) => void,
  ) {
    const a = (await accounts()).find((a) => a.id === account?.id);
    if (!a) throw failure('not_found', messages.accountMissing);
    const password = await ctx.secrets.get('password:' + a.id);
    if (!password) {
      ctx.publish.notifyAccountsChanged('wordpress');
      throw failure('not_found', messages.passwordMissing);
    }
    const pendingKey = `pending:${article.path}:${a.id}`;
    const pending = await ctx.storage.get<PublishRecord>(pendingKey);
    if (pending) {
      const history = await ctx.publishHistory.list(article.path);
      if (
        !history.some(
          (h) =>
            h.platform === pending.platform &&
            h.account === pending.account &&
            h.id === pending.id,
        )
      )
        await ctx.publishHistory.add(article.path, pending);
      await ctx.storage.delete(pendingKey);
    }
    const tree = parse(article.body),
      refs = images(tree),
      rewrites = new Map<string, string>();
    let i = 0;
    for (const { url } of refs) {
      const path = ctx.workspace.resolve(article.path, url);
      if (!path || rewrites.has(url)) continue;
      progress(
        messages.imageProgress(
          ++i,
          refs.filter((r) => ctx.workspace.resolve(article.path, r.url)).length,
        ),
      );
      const data = await ctx.workspace.readFile(path);
      const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer);
      const hash = Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      const key = `media:${a.id}:${hash}`;
      let media = await ctx.storage.get<{
        url: string;
        mediaId: number;
        uploadedAt: string;
      }>(key);
      if (!media) {
        const r = await request(a, password, 'media', {
          method: 'POST',
          body: {
            multipart: [
              { name: 'file', fileName: path.split('/').pop(), data },
            ],
          },
        });
        const m = r.body as any;
        if (!m?.source_url || !m.id)
          throw failure('invalid', messages.invalidMedia);
        media = {
          url: m.source_url,
          mediaId: m.id,
          uploadedAt: new Date().toISOString(),
        };
        try {
          await ctx.storage.set(key, media);
        } catch {
          /* Cache persistence must not fail a publish. */
        }
      }
      rewrites.set(url, media.url);
    }
    const categories = await terms(
        a,
        password,
        'categories',
        article.meta.categories,
      ),
      tags = await terms(a, password, 'tags', article.meta.tags);
    const status = options.status ?? 'publish';
    if (!['draft', 'publish'].includes(status))
      throw failure('invalid', messages.invalidStatus);
    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: article.title,
        content: toHtml(tree, {
          rewriteImage: (url) => rewrites.get(url) ?? url,
        }),
        status,
        categories,
        tags,
      }),
    };
    const previous = (await ctx.publishHistory.list(article.path)).find(
      (h) => h.platform === 'wordpress' && h.account === a.id,
    );
    let response: Awaited<ReturnType<typeof request>>;
    try {
      response = await request(
        a,
        password,
        previous?.id ? 'posts/' + encodeURIComponent(previous.id) : 'posts',
        init,
      );
    } catch (e) {
      if (previous?.id && (e as SaffronError).code === 'not_found')
        response = await request(a, password, 'posts', init);
      else throw e;
    }
    const post = response.body as any;
    if (!post?.id || (status === 'publish' && !post.link))
      throw failure('invalid', messages.invalidPost);
    const url =
      status === 'publish'
        ? post.link
        : `${a.site}/wp-admin/post.php?post=${post.id}&action=edit`;
    const record: PublishRecord = {
      platform: 'wordpress',
      account: a.id,
      id: String(post.id),
      url,
      status: status === 'publish' ? messages.public : messages.draft,
      at: new Date().toISOString(),
    };
    try {
      await ctx.storage.set(pendingKey, record);
      await ctx.publishHistory.add(article.path, record);
      await ctx.storage.delete(pendingKey);
    } catch (e) {
      throw failure('io', messages.historyWriteFailed, (e as Error).message);
    }
    return { kind: 'published', url } as const;
  }
  return {
    verify,
    publish,
    addAccount,
    settings,
    listAccounts: async () => (await accounts()).map(display),
    async removeAccount(id: string) {
      await ctx.secrets.delete('password:' + id);
      await ctx.storage.set(
        'accounts',
        (await accounts()).filter((a) => a.id !== id),
      );
      ctx.publish.notifyAccountsChanged('wordpress');
      await settings();
    },
  };
}
export default definePlugin({
  async activate(ctx) {
    const wp = createWordPress(ctx);
    ctx.publish.registerTarget('wordpress', wp);
    ctx.commands.register('saffron.wordpress.addAccount', {
      run: () => wp.addAccount(),
    });
    ctx.ui.onAction('settings', async (action) => {
      if (action.nodeId === 'add')
        await wp.addAccount({ windowId: action.windowId });
      if (action.nodeId.startsWith('delete:'))
        await wp.removeAccount(action.nodeId.slice(7));
    });
    await wp.settings();
  },
});
