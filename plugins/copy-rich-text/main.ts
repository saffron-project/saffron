import { images, parse, toHtml } from '@saffron/markdown';
import {
  definePlugin,
  type PluginContext,
  type PublishRequest,
  SaffronError,
} from '@saffron/plugin-api';
import { messages } from '../_shared/messages.js';
export const inlineStyles: Record<string, string> = {
  h1: 'font-size:30px;font-weight:700',
  h2: 'font-size:24px;font-weight:600',
  h3: 'font-size:20px;font-weight:600',
  h4: 'font-size:18px;font-weight:600',
  h5: 'font-size:16px;font-weight:600',
  h6: 'font-size:14px;font-weight:600',
  blockquote: 'border-left:3px solid #888;padding-left:15px;color:#555',
  pre: 'font-family:monospace;background:#f1f2f4;padding:15px',
  code: 'font-family:monospace;background:#f1f2f4',
  table: 'border-collapse:collapse',
  td: 'border:1px solid #aaa;padding:5px 10px',
  th: 'border:1px solid #aaa;padding:5px 10px;font-weight:700',
  ul: 'padding-left:25px',
  ol: 'padding-left:25px',
  img: 'max-width:100%',
};
export function mimeType(path: string) {
  return (
    (
      {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        svg: 'image/svg+xml',
        avif: 'image/avif',
      } as Record<string, string>
    )[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'
  );
}
export async function base64(data: Uint8Array) {
  const chunks: string[] = [];
  // A multiple of three avoids padding between independently encoded chunks.
  for (let i = 0; i < data.length; i += 32766) {
    chunks.push(btoa(String.fromCharCode(...data.subarray(i, i + 32766))));
    if (i % (32766 * 32) === 0)
      await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return chunks.join('');
}

export function configuredUrl(
  ctx: PluginContext,
  options: Record<string, string>,
) {
  const fail = (message: string): never => {
    ctx.ui.notify({ level: 'error', title: message });
    throw new SaffronError('invalid', message);
  };
  const raw = Object.prototype.hasOwnProperty.call(options, 'url')
    ? options.url
    : ctx.settings.get<string>('url');
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return fail(messages.urlPublishMissing);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return fail(messages.urlPublishInvalid);
  }
  if (
    !/^https?:\/\//i.test(value) ||
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
  )
    return fail(messages.urlPublishInvalid);
  const href = parsed.href;
  if (/%(?![0-9a-fA-F]{2})/.test(href)) return fail(messages.urlPublishInvalid);
  return href;
}

export async function copyArticle(
  ctx: PluginContext,
  { article, options }: PublishRequest,
) {
  const targetUrl = configuredUrl(ctx, options);
  const tree = parse(article.body),
    rewrites = new Map<string, string>();
  for (const { url } of images(tree)) {
    const path = ctx.workspace.resolve(article.path, url);
    if (path && !rewrites.has(url)) {
      const data = await ctx.workspace.readFile(path);
      rewrites.set(url, `data:${mimeType(path)};base64,${await base64(data)}`);
    }
  }
  await ctx.clipboard.write({
    text: article.body,
    html: toHtml(tree, {
      inlineStyles,
      rewriteImage: (pageUrl) => rewrites.get(pageUrl) ?? pageUrl,
    }),
  });
  await ctx.shell.openExternal(targetUrl);
  return { kind: 'copied' } as const;
}
export default definePlugin({
  activate(ctx) {
    ctx.publish.registerTarget('copy-rich-text', {
      publish: (req) => copyArticle(ctx, req),
    });
  },
});
