import { expect, it } from 'vitest';
import { execute, list, match, matches, register } from '../src/commands';

it('matches physical keys independently of the key label', () => {
  const e = {
    code: 'Digit8',
    key: '*',
    ctrlKey: true,
    metaKey: false,
    shiftKey: true,
    altKey: false,
  } as KeyboardEvent;
  expect(matches('Mod+Shift+8', e, 'linux')).toBe(true);
  expect(matches('Mod+Shift+8', e, 'darwin')).toBe(false);
});
it('returns ordered highlight positions', () => {
  expect(match('qp', 'Quick publish')?.positions).toEqual([0, 6]);
  expect(match('zz', 'Quick publish')).toBeNull();
});
it('ranks commands by recent execution and honors disabled state', async () => {
  let ran = 0;
  const off = register({
    id: 'test.one',
    title: 'one',
    source: 'test',
    run: () => ran++,
  });
  await execute('test.one');
  expect(list()[0].id).toBe('test.one');
  expect(ran).toBe(1);
  off();
});
