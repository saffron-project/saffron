import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.ui.setView('panel', { type: 'button', id: 'click', label: '点击' });
    ctx.ui.onAction('panel', (a) =>
      ctx.ui.setView('panel', { type: 'text', text: a.nodeId }),
    );
  },
});
