import {
  type ArticleRef,
  definePlugin,
  type PluginContext,
} from '@saffron/plugin-api';
import { messages } from '../_shared/messages.js';

// biome-ignore lint/suspicious/noControlCharactersInRegex: filenames must reject control characters.
const invalidNameCharacters = /[/\\:*?"<>|\x00-\x1f\x7f ]/g;
export function cleanName(name: string): string {
  return (
    name.trim().replace(invalidNameCharacters, '-').replace(/\.+$/, '') ||
    'image'
  );
}
const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};
export async function saveImages(
  ctx: PluginContext,
  files: { name: string; type?: string; data: Uint8Array }[],
  article: ArticleRef,
) {
  const refs: string[] = [];
  for (const file of files) {
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace('T', '-')
      .slice(0, 15);
    const name = file.name
      ? cleanName(file.name)
      : `image-${stamp}.${extensions[file.type ?? ''] ?? 'png'}`;
    const ref = await ctx.workspace.writeAsset(article.path, name, file.data);
    refs.push(`![](<${ref.split('/').map(encodeURIComponent).join('/')}>)`);
  }
  return refs.join('\n');
}
export default definePlugin({
  async activate(ctx) {
    let current: ArticleRef | null = null;
    const command = ctx.commands.register('saffron.image.insert', {
      enabled: false,
      async run() {
        const result = await ctx.workspace.pickFiles({
          title: messages.insertImage,
          exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'],
          multiple: true,
        });
        for (const file of result.skipped)
          ctx.ui.notify({
            level: 'error',
            title:
              file.reason === 'too_large'
                ? messages.imageTooLarge
                : messages.imageUnreadable,
            detail: file.name,
          });
        current = await ctx.workspace.current();
        if (!current || !result.files.length) return;
        await ctx.editor.insertMarkdown(
          await saveImages(ctx, result.files, current),
        );
      },
    });
    ctx.workspace.onDidChangeCurrent((a) => {
      current = a;
      command.setEnabled(!!a);
    });
    current = await ctx.workspace.current();
    command.setEnabled(!!current);
    ctx.editor.registerDropHandler(
      { mimeTypes: Object.keys(extensions) },
      async (files, article) =>
        files.length ? saveImages(ctx, files, article) : undefined,
    );
  },
});
