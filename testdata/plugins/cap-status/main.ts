import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.commands.register('test.cap-status.run', {
      run: () => ctx.ui.notify({ level: 'info', title: '状态项点击成功' }),
    });
    ctx.ui.setStatus('status', {
      text: '测试状态',
      command: 'test.cap-status.run',
    });
  },
});
