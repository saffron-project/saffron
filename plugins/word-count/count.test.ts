import type { PluginContext } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import plugin from './main.js';

it('coalesces updates to the newest content and clears when no article is open', async () => {
  vi.useFakeTimers();
  let content: Function = () => {},
    current: Function = () => {};
  let article: any = {
    path: 'a.md',
    title: 'A',
    meta: {},
    body: 'Saffron 是写作工具，v2 版本。',
  };
  const status = vi.fn();
  const ctx = {
    workspace: {
      getCurrentContent: async () => article,
      onDidChangeContent: (cb: Function) => {
        content = cb;
      },
      onDidChangeCurrent: (cb: Function) => {
        current = cb;
      },
    },
    ui: { setStatus: status },
  } as unknown as PluginContext;
  try {
    await plugin.activate(ctx);
    await vi.runAllTimersAsync();
    expect(status).toHaveBeenLastCalledWith('count', { text: '9 字' });
    content({ ...article, body: '一' });
    content({ ...article, body: '一二三' });
    await vi.runAllTimersAsync();
    expect(status).toHaveBeenLastCalledWith('count', { text: '3 字' });
    article = null;
    await current(null);
    await vi.runAllTimersAsync();
    expect(status).toHaveBeenLastCalledWith('count', null);
  } finally {
    vi.useRealTimers();
  }
});
