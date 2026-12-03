import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    const render = () =>
      ctx.ui.setView('settings', {
        type: 'text',
        text: String(ctx.settings.get('enabled')),
      });
    ctx.settings.onDidChange(render);
    render();
  },
});
