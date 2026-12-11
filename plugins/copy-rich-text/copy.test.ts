import type { PluginContext, PublishRequest } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import { messages } from '../_shared/messages.js';
import { copyArticle } from './main.js';

function publishRequest(body = '正文', url?: string): PublishRequest {
  return {
    article: { path: 'a.md', title: 'No title', meta: {}, body },
    account: null,
    options: url === undefined ? {} : { url },
  };
}
function context(legacyUrl?: string) {
  const write = vi.fn(),
    openExternal = vi.fn(),
    notify = vi.fn(),
    add = vi.fn();
  const ctx = {
    settings: { get: () => legacyUrl },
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
  const { ctx, write, openExternal, add } = context();
  expect(
    await copyArticle(
      ctx,
      publishRequest(
        '![one](x.png) ![two][x] ![](https://site/img.png)\n\n[x]: y.jpg',
        'https://example.com/editor',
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

it('uses the legacy plugin URL only when a card has no URL option', async () => {
  const { ctx, openExternal } = context('https://legacy.example/editor');
  await copyArticle(ctx, publishRequest());
  await copyArticle(ctx, publishRequest('正文', 'https://card.example/editor'));
  expect(openExternal).toHaveBeenNthCalledWith(
    1,
    'https://legacy.example/editor',
  );
  expect(openExternal).toHaveBeenNthCalledWith(
    2,
    'https://card.example/editor',
  );
});

it('does not fall back to the legacy URL when the card has an explicit empty or non-string value', async () => {
  const { ctx, write, openExternal } = context('https://legacy.example/editor');
  for (const url of ['', null, 42]) {
    const req = publishRequest();
    (req.options as Record<string, unknown>).url = url;
    await expect(copyArticle(ctx, req)).rejects.toMatchObject({
      code: 'invalid',
      message: messages.urlPublishMissing,
    });
  }
  expect(write).not.toHaveBeenCalled();
  expect(openExternal).not.toHaveBeenCalled();
});

it('opens the normalized form of a parseable URL', async () => {
  const { ctx, openExternal } = context();
  await copyArticle(
    ctx,
    publishRequest('正文', ' HTTPS://EXAMPLE.COM//editor '),
  );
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
    const { ctx, write, openExternal, notify } = context();
    await expect(
      copyArticle(ctx, publishRequest('正文', url)),
    ).rejects.toMatchObject({
      code: 'invalid',
      message,
    });
    expect(notify).toHaveBeenCalledWith({ level: 'error', title: message });
    expect(write).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  },
);
