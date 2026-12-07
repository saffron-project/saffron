import type { PluginContext, PublishRequest } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { messages } from '../_shared/messages.js';
import { copyArticle } from './main.js';

function publishRequest(body = '正文'): PublishRequest {
  return {
    article: { path: 'a.md', title: 'No title', meta: {}, body },
    account: null,
    options: {},
  };
}
function context(url: string | undefined) {
  const write = vi.fn(),
    openExternal = vi.fn(),
    notify = vi.fn(),
    add = vi.fn();
  const ctx = {
    settings: { get: () => url },
    workspace: {
      resolve: (_: string, u: string) => (u.startsWith('https:') ? null : u),
      readFile: async () => new Uint8Array([1, 2, 3]),
    },
    clipboard: { write },
    publishHistory: { add },
    shell: { openExternal },
    ui: { notify },
  } as unknown as PluginContext;
  return { ctx, write, openExternal, notify, add };
}

it('embeds images, writes HTML, opens the configured page, and writes no history', async () => {
  const { ctx, write, openExternal, add } = context(
    'https://example.com/editor',
  );
  expect(
    await copyArticle(
      ctx,
      publishRequest(
        '![one](x.png) ![two][x] ![](https://site/img.png)\n\n[x]: y.jpg',
      ),
    ),
  ).toEqual({ kind: 'copied' });
  const html = write.mock.calls[0][0].html;
  expect(html).toContain('data:image/png;base64,AQID');
  expect(html).toContain('data:image/jpeg;base64,AQID');
  expect(html).toContain('https://site/img.png');
  expect(openExternal).toHaveBeenCalledWith('https://example.com/editor');
  expect(write.mock.invocationCallOrder[0]).toBeLessThan(
    openExternal.mock.invocationCallOrder[0],
  );
  expect(add).not.toHaveBeenCalled();
});

it('opens the normalized form of a parseable URL', async () => {
  const { ctx, openExternal } = context(' HTTPS://EXAMPLE.COM//editor ');
  await copyArticle(ctx, publishRequest());
  expect(openExternal).toHaveBeenCalledWith('https://example.com//editor');
});

it.each([
  [undefined, messages.urlPublishMissing],
  ['', messages.urlPublishMissing],
  ['   ', messages.urlPublishMissing],
  ['example.com', messages.urlPublishInvalid],
  ['https:example.com', messages.urlPublishInvalid],
  ['ftp://example.com/editor', messages.urlPublishInvalid],
  ['mailto:author@example.com', messages.urlPublishInvalid],
  ['https://example.com/%', messages.urlPublishInvalid],
  ['https://example.com/%zz', messages.urlPublishInvalid],
])(
  'rejects missing or invalid URL %j before side effects',
  async (url, message) => {
    const { ctx, write, openExternal, notify } = context(url);
    await expect(copyArticle(ctx, publishRequest())).rejects.toMatchObject({
      code: 'invalid',
      message,
    });
    expect(notify).toHaveBeenCalledWith({ level: 'error', title: message });
    expect(write).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  },
);
