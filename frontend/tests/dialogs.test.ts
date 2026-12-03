import type { DialogResult, DialogSpec } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { PluginDialogs } from '../src/plugin-host/dialogs';

const spec: DialogSpec = {
  title: 'first',
  view: { type: 'empty', text: '' },
  buttons: [],
};
it('serializes a plugin dialogs and subscribes only to the current remote result', async () => {
  const callbacks: ((r: DialogResult) => void)[] = [],
    stops = vi.fn();
  const queue = new PluginDialogs(
    () => {
      throw Error('unexpected local');
    },
    (_window, _spec, done) => {
      callbacks.push(done);
      return { update() {}, close() {}, stop: stops };
    },
  );
  const first = queue.show(spec, 'window'),
    second = queue.show({ ...spec, title: 'second' }, 'window');
  expect(callbacks).toHaveLength(1);
  callbacks[0]({ button: 'one', values: {} });
  expect(await first).toEqual({ button: 'one', values: {} });
  await Promise.resolve();
  expect(callbacks).toHaveLength(2);
  callbacks[0]({ button: 'late', values: {} });
  let resolved = false;
  void second.then(() => {
    resolved = true;
  });
  await Promise.resolve();
  expect(resolved).toBe(false);
  callbacks[1]({ button: 'two', values: {} });
  expect((await second).button).toBe('two');
  expect(stops).toHaveBeenCalled();
});
it('settles current and queued dialogs when their destination closes', async () => {
  const queue = new PluginDialogs(
    () => {
      throw Error('local');
    },
    () => ({ update() {}, close() {}, stop() {} }),
  );
  const a = queue.show(spec, 'closed'),
    b = queue.show(spec, 'closed');
  queue.cancelWindow('closed');
  expect((await a).button).toBeNull();
  expect((await b).button).toBeNull();
});
