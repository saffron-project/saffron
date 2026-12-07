import { type Account, definePlugin } from '@saffron/plugin-api';

const testAccount: Account = { id: 'account', label: '测试账号' };

export default definePlugin({
  activate(ctx) {
    ctx.publish.registerTarget('test-api', {
      async listAccounts() {
        return (await ctx.storage.get<Account[]>('accounts')) ?? [];
      },
      async addAccount() {
        await ctx.storage.set('accounts', [testAccount]);
        ctx.publish.notifyAccountsChanged('test-api');
        return testAccount;
      },
      async publish({ article, account, options }, progress) {
        if (!account) throw new Error('测试 API 需要账号');
        progress('上传测试文章');
        const response = await ctx.net.fetch('https://api.example.test/posts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: article.title,
            content: article.body,
            status: options.status,
          }),
          responseType: 'json',
        });
        if (response.status < 200 || response.status >= 300)
          throw new Error('测试 API 返回 ' + response.status);
        const body = response.body as { id?: unknown; url?: unknown };
        const url =
          typeof body.url === 'string'
            ? body.url
            : 'https://api.example.test/posts/1';
        await ctx.publishHistory.add(article.path, {
          platform: 'test-api',
          account: account.id,
          url,
          id: String(body.id ?? 1),
          status: options.status === 'draft' ? '草稿' : '公开',
          at: new Date().toISOString(),
        });
        return { kind: 'published', url } as const;
      },
    });
  },
});
