import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    if (ctx.settings.get('failActivation')) throw Error('测试激活失败');
    ctx.commands.register('test.cap-crash.run', {
      run() {
        throw Error('测试命令异常');
      },
    });
  },
});
