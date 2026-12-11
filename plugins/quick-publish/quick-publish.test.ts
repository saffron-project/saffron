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

it('collects target setup while adding a card and stores it in publish options', async () => {
  const commands = new Map<string, any>();
  let view: any,
    setupSpec: any,
    stored: any[] = [];
  const target = {
    id: 'copy-rich-text',
    pluginId: 'saffron.copy-rich-text',
    name: 'url 发布',
    mode: 'copy',
    needsAccount: false,
    setup: [
      {
        key: 'url',
        title: '网页 URL',
        type: 'string',
        default: '',
        placeholder: 'https://example.com/editor',
      },
    ],
  };
  const ctx = {
    storage: {
      get: async () => [],
      set: async (_: string, value: any[]) => {
        stored = value;
      },
    },
    workspace: {
      current: async () => ({ path: 'a.md', title: 'A' }),
      onDidChangeCurrent: () => ({ dispose() {} }),
      onDidChangeMeta: () => ({ dispose() {} }),
    },
    commands: {
      register: (id: string, def: any) => {
        commands.set(id, def);
        return { setEnabled() {}, dispose() {} };
      },
    },
    publish: {
      list: async () => [target],
      onDidChangeTargets: () => ({ dispose() {} }),
    },
    publishHistory: { list: async () => [] },
    ui: {
      setView: (_: string, v: any) => {
        view = v;
      },
      onAction: () => ({ dispose() {} }),
      showDialog: async (spec: any) => {
        if (spec.title === '选择平台')
          return { button: 'choose', values: { id: target.id } };
        setupSpec = spec;
        return {
          button: 'add',
          values: { url: 'https://example.com/editor' },
        };
      },
    },
  } as unknown as PluginContext;
  await activateQuickPublish(ctx);
  await commands.get('saffron.quick-publish.addCard').run();
  expect(setupSpec).toMatchObject({ title: '设置 url 发布' });
  expect(setupSpec.view.children[0]).toMatchObject({
    type: 'input',
    id: 'url',
    label: '网页 URL',
    placeholder: 'https://example.com/editor',
  });
  expect(stored).toHaveLength(1);
  expect(stored[0].options).toEqual({ url: 'https://example.com/editor' });
  expect(JSON.stringify(view)).toContain('https://example.com/editor');
});

it('drops the card and notifies when persisting a new card fails', async () => {
  const commands = new Map<string, any>();
  let view: any;
  const notify = vi.fn();
  const target = {
    id: 'copy-rich-text',
    pluginId: 'saffron.copy-rich-text',
    name: 'url 发布',
    mode: 'copy',
    needsAccount: false,
    setup: [{ key: 'url', title: '网页 URL', type: 'string', default: '' }],
  };
  const ctx = {
    storage: {
      get: async () => [],
      set: async () => {
        throw Error('存储空间不足');
      },
    },
    workspace: {
      current: async () => ({ path: 'a.md', title: 'A' }),
      onDidChangeCurrent: () => ({ dispose() {} }),
      onDidChangeMeta: () => ({ dispose() {} }),
    },
    commands: {
      register: (id: string, def: any) => {
        commands.set(id, def);
        return { setEnabled() {}, dispose() {} };
      },
    },
    publish: {
      list: async () => [target],
      onDidChangeTargets: () => ({ dispose() {} }),
    },
    publishHistory: { list: async () => [] },
    ui: {
      setView: (_: string, v: any) => {
        view = v;
      },
      onAction: () => ({ dispose() {} }),
      notify,
      showDialog: async (spec: any) =>
        spec.title === '选择平台'
          ? { button: 'choose', values: { id: target.id } }
          : { button: 'add', values: { url: 'https://example.com/editor' } },
    },
  } as unknown as PluginContext;
  await activateQuickPublish(ctx);
  await commands.get('saffron.quick-publish.addCard').run();
  expect(notify).toHaveBeenCalledWith({
    level: 'error',
    title: '存储空间不足',
  });
  expect(JSON.stringify(view)).not.toContain('https://example.com/editor');
});

it('serializes concurrent mutations so a delete cannot erase a pending add', async () => {
  const commands = new Map<string, any>();
  const actions = new Map<string, any>();
  let view: any;
  const writes: any[][] = [];
  const pending: (() => void)[] = [];
  const target = {
    id: 'copy-rich-text',
    pluginId: 'saffron.copy-rich-text',
    name: 'url 发布',
    mode: 'copy',
    needsAccount: false,
    setup: [{ key: 'url', title: '网页 URL', type: 'string', default: '' }],
  };
  const ctx = {
    storage: {
      get: async () => [
        { id: 'old', targetId: 'copy-rich-text', accountId: null, options: {} },
      ],
      set: async (_: string, value: any[]) => {
        writes.push(value.map((c) => c.id));
        await new Promise<void>((resolve) => pending.push(resolve));
      },
    },
    workspace: {
      current: async () => ({ path: 'a.md', title: 'A' }),
      onDidChangeCurrent: () => ({ dispose() {} }),
      onDidChangeMeta: () => ({ dispose() {} }),
    },
    commands: {
      register: (id: string, def: any) => {
        commands.set(id, def);
        return { setEnabled() {}, dispose() {} };
      },
    },
    publish: {
      list: async () => [target],
      onDidChangeTargets: () => ({ dispose() {} }),
    },
    publishHistory: { list: async () => [] },
    ui: {
      setView: (_: string, v: any) => {
        view = v;
      },
      onAction: (id: string, cb: any) => {
        actions.set(id, cb);
        return { dispose() {} };
      },
      notify: vi.fn(),
      showDialog: async (spec: any) =>
        spec.title === '选择平台'
          ? { button: 'choose', values: { id: target.id } }
          : { button: 'add', values: { url: 'https://example.com/editor' } },
    },
  } as unknown as PluginContext;
  await activateQuickPublish(ctx);
  const adding = commands.get('saffron.quick-publish.addCard').run();
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toEqual(['old', expect.any(String)]);
  const deleting = actions.get('cards')({
    nodeId: 'old',
    action: 'menu',
    value: 'delete',
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(writes).toHaveLength(1);
  pending.shift()!();
  await vi.waitFor(() => expect(writes).toHaveLength(2));
  pending.shift()!();
  await adding;
  await deleting;
  expect(writes[1]).toHaveLength(1);
  expect(writes[1][0]).not.toBe('old');
  expect(writes[1][0]).toBe(writes[0][1]);
});
