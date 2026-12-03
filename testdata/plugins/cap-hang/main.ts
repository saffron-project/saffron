import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.commands.register('test.cap-hang.run', {
      run() {
        while (true) {
          /* watchdog test only */
        }
      },
    });
  },
});
