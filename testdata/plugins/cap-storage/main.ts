import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.commands.register('test.cap-storage.run', {
      async run() {
        await ctx.storage.set('scope', ctx.pluginId);
        await ctx.secrets.set('scope', ctx.pluginId);
        const value = await ctx.storage.get('scope'),
          secret = await ctx.secrets.get('scope');
        if (value !== ctx.pluginId || secret !== ctx.pluginId)
          throw Error('存储隔离失败');
        ctx.ui.notify({ level: 'info', title: '存储隔离成功' });
      },
    });
  },
});
