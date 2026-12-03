import type { PluginContext } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { activateQuickPublish } from './main.js';

it('excludes copy cards, confirms before network and keeps independent failure states', async () => {
  const commands = new Map<string, any>();
  let view: any;
  let confirm = 'cancel';
  const run = vi.fn(async (id: string) => {
    if (id === 'bad') throw Error('失败');
    return { kind: 'published', url: 'url' };
  });
  const targets = [
    {
      id: 'good',
      pluginId: 'test.good',
      name: 'Good',
      mode: 'api',
      needsAccount: false,
    },
    {
      id: 'bad',
      pluginId: 'test.bad',
      name: 'Bad',
      mode: 'api',
      needsAccount: false,
    },
    {
      id: 'copy',
      pluginId: 'test.copy',
      name: 'Copy',
      mode: 'copy',
      needsAccount: false,
    },
  ];
  const cards = targets.map((t) => ({
    id: t.id,
    targetId: t.id,
    accountId: null,
    options: {},
  }));
  const ctx = {
    storage: { get: async () => cards, set: vi.fn() },
    workspace: {
      current: async () => ({ path: 'a.md', title: 'Article' }),
      onDidChangeCurrent: () => ({ dispose() {} }),
      onDidChangeMeta: () => ({ dispose() {} }),
    },
    commands: {
      register: (id: string, def: any) => {
        commands.set(id, def);
        return { setEnabled: vi.fn(), dispose() {} };
      },
    },
    publish: {
      list: async () => targets,
      onDidChangeTargets: () => ({ dispose() {} }),
      run,
    },
    publishHistory: { list: async () => [] },
    ui: {
      setView: (_: string, v: any) => {
        view = v;
      },
      onAction: () => ({ dispose() {} }),
      showDialog: vi.fn(async () => ({ button: confirm, values: {} })),
      notify: vi.fn(),
    },
  } as unknown as PluginContext;
  await activateQuickPublish(ctx);
  const command = commands.get('saffron.quick-publish.publishAll');
  await command.run();
  expect(run).not.toHaveBeenCalled();
  const spec = (ctx.ui.showDialog as any).mock.calls[0][0];
  expect(JSON.stringify(spec)).not.toContain('Copy');
  expect(spec.defaultButton).toBe('cancel');
  confirm = 'publish';
  await command.run();
  expect(run.mock.calls.map((c) => c[0]).sort()).toEqual(['bad', 'good']);
  expect(JSON.stringify(view)).toContain('失败');
});
it('keeps the C2 row layout and retains success links when a retry fails', async () => {
  let view: any, action: any, changed: any;
  let targets: any[] = [
    {
      id: 'wp',
      pluginId: 'test.wp',
      name: 'WordPress',
      mode: 'api',
      needsAccount: false,
      options: [
        {
          key: 'status',
          default: 'publish',
          choices: [{ value: 'publish', label: '公开' }],
        },
      ],
    },
  ];
  const ctx = {
    storage: {
      get: async () => [
        {
          id: 'one',
          targetId: 'wp',
          accountId: null,
          options: { status: 'publish' },
        },
      ],
      set: vi.fn(),
    },
    workspace: {
      current: async () => ({ path: 'a.md', title: 'A' }),
      onDidChangeCurrent: () => ({ dispose() {} }),
      onDidChangeMeta: () => ({ dispose() {} }),
    },
    commands: { register: () => ({ setEnabled() {}, dispose() {} }) },
    publish: {
      list: async () => targets,
      onDidChangeTargets: (cb: any) => {
        changed = cb;
        return { dispose() {} };
      },
      run: async () => {
        throw Error('失败');
      },
    },
    publishHistory: {
      list: async () => [
        {
          platform: 'wp',
          account: null,
          url: 'https://post.test',
          at: '2026-11-27T14:02:00Z',
        },
      ],
    },
    ui: {
      setView: (_: string, v: any) => {
        view = v;
      },
      onAction: (_: string, cb: any) => {
        action = cb;
        return { dispose() {} };
      },
    },
  } as unknown as PluginContext;
  await activateQuickPublish(ctx);
  let card = view.children[0].items[0].node;
  expect(card.children[0].type).toBe('row');
  expect(card.children[2]).toMatchObject({ type: 'row', justify: 'between' });
  expect(view.children[1].children[1].variant).toBe('primary');
  expect(JSON.stringify(view)).not.toContain('"id":"window"');
  await action({ nodeId: 'publish:one', action: 'click', windowId: 'main' });
  card = view.children[0].items[0].node;
  expect(card.children[1]).toMatchObject({
    state: 'failed',
    trailing: { type: 'row' },
  });
  expect(JSON.stringify(card.children[1])).toContain('open:one');
  targets = [];
  changed();
  await vi.waitFor(() =>
    expect(view.children[0].items[0].node.children[0].children[0].text).toBe(
      'wp',
    ),
  );
  expect(view.children[0].items[0].node.children[1].state).toBe('failed');
});
