import {
  type Account,
  type ArticleRef,
  definePlugin,
  type PluginContext,
  type TargetInfo,
  type ViewNode,
} from '@saffron/plugin-api';
import { messages } from '../_shared/messages.js';
export interface Card {
  id: string;
  targetId: string;
  accountId: string | null;
  options: Record<string, string>;
}
type State = { kind: 'publishing' | 'failed' | 'copied'; text: string };
export async function activateQuickPublish(ctx: PluginContext) {
  let cards = (await ctx.storage.get<Card[]>('cards')) ?? [],
    current: ArticleRef | null = await ctx.workspace.current(),
    selected: string | undefined,
    generation = 0;
  let targets: TargetInfo[] = [],
    accounts = new Map<string, Account[]>();
  const states = new Map<string, State>();
  const stateKey = (card: Card, path: string) =>
    JSON.stringify([card.id, path]);
  const target = (card: Card) => targets.find((t) => t.id === card.targetId);
  const available = (card: Card) => {
    const t = target(card);
    return (
      !!t &&
      (!t.needsAccount ||
        (accounts.get(t.id) ?? []).some((a) => a.id === card.accountId))
    );
  };
  let writing: Promise<unknown> = Promise.resolve();
  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = writing.then(fn);
    writing = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  async function mutateCards(fn: (current: Card[]) => Card[]) {
    await serialize(async () => {
      const next = fn(cards);
      if (next === cards) return;
      await ctx.storage.set('cards', next);
      cards = next;
    });
    await refresh();
  }
  async function refresh() {
    const g = ++generation,
      article = current;
    const next = await ctx.publish.list();
    const entries = await Promise.all(
      next.map(
        async (t) =>
          [
            t.id,
            t.needsAccount ? await ctx.publish.listAccounts(t.id) : [],
          ] as const,
      ),
    );
    const history = article ? await ctx.publishHistory.list(article.path) : [];
    if (g !== generation) return;
    targets = next;
    accounts = new Map(entries);
    const items = cards.map((card) => {
      const t = target(card),
        valid = available(card),
        s = article ? states.get(stateKey(card, article.path)) : undefined;
      const h = history.find(
        (h) =>
          h.platform === card.targetId &&
          (!t?.needsAccount || h.account === card.accountId),
      );
      const stamp = h?.at
        ? (() => {
            const d = new Date(h.at);
            return Number.isNaN(d.valueOf())
              ? h.at
              : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          })()
        : '';
      const open: ViewNode = {
        type: 'link',
        id: 'open:' + card.id,
        label: messages.open,
      };
      const status: ViewNode = s
        ? {
            type: 'status',
            state:
              s.kind === 'publishing'
                ? 'progress'
                : s.kind === 'failed'
                  ? 'failed'
                  : 'success',
            text: s.text,
            ...(s.kind === 'failed' && h
              ? {
                  trailing: {
                    type: 'row',
                    gap: 5,
                    children: [
                      { type: 'text', tone: 'muted', text: stamp },
                      open,
                    ],
                  } as ViewNode,
                }
              : {}),
          }
        : !valid
          ? { type: 'status', state: 'attention', text: messages.needsAccount }
          : h
            ? { type: 'status', state: 'success', text: stamp, trailing: open }
            : { type: 'status', state: 'idle', text: messages.pending };
      const options: ViewNode[] = (t?.options ?? []).map((o) => ({
        type: 'segmented',
        id: `option:${card.id}:${o.key}`,
        value: card.options[o.key] ?? o.default,
        options: o.choices,
      }));
      const account = accounts
        .get(card.targetId)
        ?.find((a) => a.id === card.accountId)?.label;
      const setupText = (t?.setup ?? [])
        .map((field) => card.options[field.key] ?? field.default)
        .filter((value) => value.trim());
      return {
        key: card.id,
        node: {
          type: 'card',
          id: card.id,
          selectable: true,
          selected: selected === card.id,
          menu: [
            ...(t?.needsAccount
              ? [{ id: 'settings', label: messages.accountSettings }]
              : []),
            { id: 'delete', label: messages.deleteCard },
          ],
          children: [
            {
              type: 'row',
              gap: 5,
              children: [
                { type: 'text', tone: 'title', text: t?.name ?? card.targetId },
                ...(account
                  ? [{ type: 'text', text: account } as ViewNode]
                  : []),
                ...setupText.map(
                  (text) =>
                    ({ type: 'text', text, truncate: true }) as ViewNode,
                ),
              ],
            },
            status,
            {
              type: 'row',
              justify: 'between',
              children: [
                { type: 'row', gap: 5, children: options },
                {
                  type: 'button',
                  id: 'publish:' + card.id,
                  small: true,
                  label:
                    s?.kind === 'failed'
                      ? messages.retry
                      : !valid
                        ? messages.configure
                        : t?.mode === 'copy'
                          ? messages.copy
                          : messages.publish,
                  disabled: s?.kind === 'publishing' || (valid && !article),
                },
              ],
            },
          ],
        } as ViewNode,
      };
    });
    ctx.ui.setView('cards', {
      type: 'stack',
      gap: 15,
      children: [
        { type: 'list', id: 'cards', sortable: true, items },
        {
          type: 'button',
          id: 'add',
          label: messages.addTarget,
          variant: 'text',
          trailingIcon: 'plus',
        },
      ],
    });
  }
  async function run(card: Card, path = current?.path) {
    if (!path || states.get(stateKey(card, path))?.kind === 'publishing')
      return;
    if (!available(card)) {
      const t = target(card);
      await ctx.ui.openSettings(t?.pluginId);
      return;
    }
    const key = stateKey(card, path);
    states.set(key, { kind: 'publishing', text: messages.publishing });
    void refresh();
    try {
      const result = await ctx.publish.run(
        card.targetId,
        { path, accountId: card.accountId, options: { ...card.options } },
        (text) => {
          states.set(key, { kind: 'publishing', text });
          void refresh();
        },
      );
      if (result.kind === 'copied')
        states.set(key, { kind: 'copied', text: messages.copied });
      else states.delete(key);
    } catch (e) {
      states.set(key, { kind: 'failed', text: (e as Error).message });
    }
    await refresh();
  }
  async function choose(
    title: string,
    items: { id: string; label: string }[],
    windowId: string,
    preferred?: string,
  ) {
    const listener = ctx.ui.onAction('dialog', (a) => {
      if (a.action === 'click' && items.some((i) => i.id === a.nodeId))
        ctx.ui.closeDialog({ button: 'choose', values: { id: a.nodeId } });
    });
    try {
      return await ctx.ui
        .showDialog(
          {
            title,
            view: {
              type: 'stack',
              gap: 10,
              children: items.map((i) => ({
                type: 'button',
                id: i.id,
                label: i.label,
              })),
            },
            buttons: [
              { id: 'cancel', label: messages.cancel },
              ...(preferred
                ? [
                    {
                      id: 'selected',
                      label: messages.selectNewAccount,
                      variant: 'primary' as const,
                    },
                  ]
                : []),
            ],
          },
          { windowId },
        )
        .then((r) =>
          r.button === 'selected' ? { ...r, values: { id: preferred } } : r,
        );
    } finally {
      listener.dispose();
    }
  }
  async function configureTarget(t: TargetInfo, windowId: string) {
    const fields = t.setup ?? [];
    if (!fields.length) return {} as Record<string, string>;
    const result = await ctx.ui.showDialog(
      {
        title: messages.setupTarget(t.name),
        view: {
          type: 'stack',
          gap: 10,
          children: fields.map((field) => ({
            type: 'input',
            id: field.key,
            value: field.default,
            label: field.title,
            placeholder: field.placeholder,
          })),
        },
        buttons: [
          { id: 'cancel', label: messages.cancel },
          { id: 'add', label: messages.addTarget, variant: 'primary' },
        ],
      },
      { windowId },
    );
    if (result.button !== 'add') return null;
    return Object.fromEntries(
      fields.map((field) => [
        field.key,
        String(result.values[field.key] ?? field.default),
      ]),
    );
  }
  async function add(windowId = 'main') {
    const list = await ctx.publish.list();
    const choice = await choose(
      messages.selectPlatform,
      list.map((t) => ({ id: t.id, label: t.name })),
      windowId,
    );
    const t = list.find((t) => t.id === choice.values.id);
    if (!t) return;
    let accountId: string | null = null;
    if (t.needsAccount) {
      let preferred: string | undefined;
      for (;;) {
        const list = await ctx.publish.listAccounts(t.id);
        const result = await choose(
          messages.selectAccount,
          [
            ...list.map((a) => ({ id: a.id, label: a.label })),
            { id: 'new-account', label: messages.addNewAccount },
          ],
          windowId,
          preferred,
        );
        if (result.values.id === 'new-account') {
          try {
            preferred = (await ctx.publish.addAccount(t.id, { windowId }))?.id;
          } catch (e) {
            ctx.ui.notify({ level: 'error', title: (e as Error).message });
          }
          continue;
        }
        const account = list.find((a) => a.id === result.values.id);
        if (!account) return;
        accountId = account.id;
        break;
      }
    }
    const setup = await configureTarget(t, windowId);
    if (!setup) return;
    const card = {
      id: crypto.randomUUID(),
      targetId: t.id,
      accountId,
      options: {
        ...setup,
        ...Object.fromEntries((t.options ?? []).map((o) => [o.key, o.default])),
      },
    };
    try {
      await mutateCards((current) => [...current, card]);
    } catch (e) {
      ctx.ui.notify({ level: 'error', title: (e as Error).message });
    }
  }
  ctx.commands.register('saffron.quick-publish.publishCard', {
    run: async () => {
      const card = cards.find((c) => c.id === selected);
      if (card) await run(card);
      else ctx.ui.notify({ level: 'info', title: messages.selectCardFirst });
    },
  });
  ctx.commands.register('saffron.quick-publish.addCard', { run: () => add() });
  ctx.workspace.onDidChangeCurrent((a) => {
    current = a;
    void refresh();
  });
  ctx.workspace.onDidChangeMeta((path) => {
    if (path === current?.path) void refresh();
  });
  ctx.publish.onDidChangeTargets(() => {
    void refresh();
  });
  ctx.ui.onAction('cards', async (a) => {
    if (a.action === 'select') {
      selected =
        typeof a.value === 'string' && cards.some((c) => c.id === a.value)
          ? a.value
          : a.nodeId;
      await refresh();
      return;
    }
    if (a.nodeId === 'add') {
      await add(a.windowId);
      return;
    }
    if (
      a.nodeId === 'cards' &&
      a.action === 'reorder' &&
      Array.isArray(a.value)
    ) {
      const order = a.value as string[];
      await mutateCards((current) => {
        if (
          order.length !== current.length ||
          new Set(order).size !== current.length ||
          order.some((id) => !current.some((c) => c.id === id))
        )
          return current;
        return order.map((id) => current.find((c) => c.id === id)!);
      });
      return;
    }
    if (a.nodeId.startsWith('publish:')) {
      const c = cards.find((c) => c.id === a.nodeId.slice(8));
      if (c) {
        selected = c.id;
        await run(c);
      }
      return;
    }
    if (a.nodeId.startsWith('open:')) {
      const c = cards.find((c) => c.id === a.nodeId.slice(5));
      if (c && current) {
        const h = (await ctx.publishHistory.list(current.path)).find(
          (h) =>
            h.platform === c.targetId &&
            (!target(c)?.needsAccount || h.account === c.accountId),
        );
        if (h) await ctx.shell.openExternal(h.url);
      }
      return;
    }
    if (a.nodeId.startsWith('option:')) {
      const [, id, key] = a.nodeId.split(':');
      const c = cards.find((c) => c.id === id);
      if (
        c &&
        target(c)
          ?.options?.find((o) => o.key === key)
          ?.choices.some((v) => v.value === a.value)
      ) {
        await mutateCards((current) =>
          current.map((x) =>
            x.id === c.id
              ? { ...x, options: { ...x.options, [key]: String(a.value) } }
              : x,
          ),
        );
      }
      return;
    }
    const c = cards.find((c) => c.id === a.nodeId);
    if (c && a.action === 'menu') {
      if (a.value === 'delete') {
        await mutateCards((current) => current.filter((x) => x.id !== c.id));
      } else if (a.value === 'settings')
        await ctx.ui.openSettings(target(c)?.pluginId);
    }
  });
  await refresh();
}
export default definePlugin({ activate: activateQuickPublish });
