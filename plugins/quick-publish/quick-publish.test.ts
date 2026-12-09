import type { PluginContext } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { activateQuickPublish } from './main.js';

it('does not register publish-all and renders a compact add action', async () => {
  const commands = new Map<string, any>();
  let view: any;
  const ctx = {
    storage: { get: async () => [], set: vi.fn() },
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
      list: async () => [],
      onDidChangeTargets: () => ({ dispose() {} }),
    },
    publishHistory: { list: async () => [] },
    ui: {
      setView: (_: string, v: any) => {
        view = v;
      },
      onAction: () => ({ dispose() {} }),
      notify: vi.fn(),
    },
  } as unknown as PluginContext;
  await activateQuickPublish(ctx);
  expect(commands.has('saffron.quick-publish.publishAll')).toBe(false);
  expect(view.children[1]).toMatchObject({
    type: 'button',
    id: 'add',
    label: '添加',
    variant: 'text',
    trailingIcon: 'plus',
  });
  expect(JSON.stringify(view)).not.toContain('一键发布');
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
  expect(view.children[1]).toMatchObject({
    variant: 'text',
    trailingIcon: 'plus',
  });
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
