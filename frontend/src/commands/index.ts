import { writable } from 'svelte/store';
export interface Command {
  id: string;
  title: string;
  source: string;
  pluginId?: string;
  keybinding?: string;
  run(...args: unknown[]): unknown | Promise<unknown>;
  enabled?(): boolean;
  scope?: 'articleList';
}
const commands = new Map<string, Command>(),
  recent: string[] = [];
let articleList = false,
  opener: (p: string) => void = () => {};
let paletteInstance = 0;
export const palette = writable<{
  open: boolean;
  query: string;
  instance: number;
}>({
  open: false,
  query: '',
  instance: 0,
});
export function register(c: Command) {
  if (commands.has(c.id)) throw Error('Duplicate command ' + c.id);
  if (
    c.keybinding &&
    [...commands.values()].some((x) => x.keybinding === c.keybinding)
  ) {
    console.warn('Shortcut conflict', c.id);
    c = { ...c, keybinding: undefined };
  }
  commands.set(c.id, c);
  return () => {
    commands.delete(c.id);
  };
}
export async function execute(id: string, ...args: unknown[]) {
  const c = commands.get(id);
  if (!c || c.enabled?.() === false) return;
  const result = await c.run(...args);
  const index = recent.indexOf(id);
  if (index >= 0) recent.splice(index, 1);
  recent.unshift(id);
  recent.splice(20);
  return result;
}
export function list() {
  return [...commands.values()]
    .filter((c) => c.enabled?.() !== false)
    .sort((a, b) => {
      const x = recent.indexOf(a.id),
        y = recent.indexOf(b.id);
      return (
        (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.title.localeCompare(b.title)
      );
    });
}
export function openPalette(mode: 'commands' | 'files') {
  paletteInstance += 1;
  palette.set({
    open: true,
    query: mode === 'commands' ? '>' : '',
    instance: paletteInstance,
  });
}
export function setArticleOpener(fn: typeof opener) {
  opener = fn;
}
export function openFile(path: string) {
  opener(path);
}
export function isScopeActive() {
  return articleList;
}
export function setScope(_: 'articleList', active: boolean) {
  articleList = active;
}
export function match(query: string, target: string) {
  const positions: number[] = [];
  let at = 0,
    score = 0;
  for (const ch of query.toLowerCase()) {
    const i = target.toLowerCase().indexOf(ch, at);
    if (i < 0) return null;
    score += i === at ? 10 : 0;
    score += i === 0 || /[\s./-]/.test(target[i - 1]) ? 5 : 0;
    score -= i / 100;
    positions.push(i);
    at = i + 1;
  }
  return { score, positions };
}
export function matches(binding: string, e: KeyboardEvent, os: string) {
  const parts = binding.split('+'),
    key = parts.pop()!;
  const code = /^[A-Z]$/i.test(key)
    ? 'Key' + key.toUpperCase()
    : /^\d$/.test(key)
      ? 'Digit' + key
      : (
          { ',': 'Comma', '-': 'Minus', '.': 'Period', '/': 'Slash' } as Record<
            string,
            string
          >
        )[key] || key;
  const mod = parts.includes('Mod');
  return (
    e.code === code &&
    e.metaKey === (mod && os === 'darwin') &&
    e.ctrlKey === (parts.includes('Ctrl') || (mod && os !== 'darwin')) &&
    e.altKey === parts.includes('Alt') &&
    e.shiftKey === parts.includes('Shift')
  );
}
export function installShortcuts(os: string) {
  const handler = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    for (const c of commands.values())
      if (
        c.keybinding &&
        (!c.scope || articleList) &&
        c.enabled?.() !== false &&
        matches(c.keybinding, e, os)
      ) {
        e.preventDefault();
        void execute(c.id).catch(console.error);
        return;
      }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}
export function formatShortcut(s: string, os: string) {
  return os === 'darwin'
    ? s
        .replace('Mod', '⌘')
        .replace('Shift', '⇧')
        .replace('Alt', '⌥')
        .replace(/\+/g, '')
    : s.replace('Mod', 'Ctrl');
}
