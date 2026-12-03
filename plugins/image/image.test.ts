import type { PluginContext } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { cleanName, saveImages } from './main.js';

it('cleans file names and uses final asset references with encoded segments', async () => {
  const writeAsset = vi.fn(async () => 'assets/pic (2)#.png');
  const ctx = { workspace: { writeAsset } } as unknown as PluginContext;
  expect(cleanName(' a b?.png. ')).toBe('a-b-.png');
  expect(
    await saveImages(ctx, [{ name: 'a.png', data: new Uint8Array([1]) }], {
      path: 'notes/a.md',
      title: 'a',
    }),
  ).toBe('![](<assets/pic%20(2)%23.png>)');
  expect(writeAsset.mock.calls[0][0]).toBe('notes/a.md');
});
it('includes jpeg in the native file picker filter', async () => {
  const { default: definition } = await import('./main.js');
  let command: any;
  const pickFiles = vi.fn(async () => ({ files: [], skipped: [] }));
  const ctx = {
    commands: {
      register: (_: string, c: any) => {
        command = c;
        return { setEnabled() {}, dispose() {} };
      },
    },
    workspace: {
      current: async () => null,
      pickFiles,
      onDidChangeCurrent: () => ({ dispose() {} }),
    },
    editor: { registerDropHandler: () => ({ dispose() {} }) },
  } as unknown as PluginContext;
  await definition.activate(ctx);
  await command.run();
  expect(pickFiles.mock.calls[0][0].exts).toContain('jpeg');
});
