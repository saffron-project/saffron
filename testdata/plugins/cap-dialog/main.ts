import { definePlugin } from '@saffron/plugin-api';
export default definePlugin({
  activate(ctx) {
    ctx.commands.register('test.cap-dialog.run', {
      run: () =>
        ctx.ui.showDialog({
          title: '测试对话框',
          view: { type: 'input', id: 'value', value: '' },
          buttons: [
            { id: 'cancel', label: '取消' },
            { id: 'save', label: '保存' },
          ],
          busyButton: 'save',
          onBusyClick: (values) =>
            ctx.ui.closeDialog({ button: 'save', values }),
        }),
    });
  },
});
