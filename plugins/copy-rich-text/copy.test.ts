import type { PluginContext } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { copyArticle } from './main.js';

it('embeds both image forms and writes actual HTML without history or browser side effects', async () => {
  const write = vi.fn();
  const ctx = {
    workspace: {
      resolve: (_: string, u: string) => (u.startsWith('https:') ? null : u),
      readFile: async () => new Uint8Array([1, 2, 3]),
    },
    clipboard: { write },
    publishHistory: { add: vi.fn() },
    shell: { openExternal: vi.fn() },
  } as unknown as PluginContext;
  expect(
    await copyArticle(ctx, {
      article: {
        path: 'a.md',
        title: 'No title',
        meta: {},
        body: '![one](x.png) ![two][x] ![](https://site/img.png)\n\n[x]: y.jpg',
      },
      account: null,
      options: {},
    }),
  ).toEqual({ kind: 'copied' });
  const html = write.mock.calls[0][0].html;
  expect(html).toContain('data:image/png;base64,AQID');
  expect(html).toContain('data:image/jpeg;base64,AQID');
  expect(html).toContain('https://site/img.png');
  expect(ctx.publishHistory.add).not.toHaveBeenCalled();
  expect(ctx.shell.openExternal).not.toHaveBeenCalled();
});
