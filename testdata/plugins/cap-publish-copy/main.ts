import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.publish.registerTarget('test-copy', {
      async publish({ article }) {
        await ctx.clipboard.write({
          text: article.body,
          html: '<p>测试复制</p>',
        });
        await ctx.shell.openExternal('https://example.com/editor');
        return { kind: 'copied' };
      },
    });
  },
});
