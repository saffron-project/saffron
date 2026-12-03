import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.commands.register('test.cap-command.run', {
      run: () => ctx.ui.notify({ level: 'info', title: '命令已执行' }),
    });
  },
});
