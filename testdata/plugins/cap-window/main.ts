import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.ui.setView('panel', { type: 'button', id: 'open', label: '窗口' });
    ctx.ui.onAction('panel', () => ctx.ui.openWindow('panel'));
    ctx.ui.onDidCloseWindow(() =>
      ctx.ui.setView('panel', { type: 'text', text: '已回到插件区' }),
    );
  },
});
