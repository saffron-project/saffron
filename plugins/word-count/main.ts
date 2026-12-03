import { parse, wordCount } from '@saffron/markdown';
import { type Article, definePlugin } from '@saffron/plugin-api';
import { messages } from '../_shared/messages.js';
export default definePlugin({
  async activate(ctx) {
    let generation = 0,
      running = false,
      latest: Article | null = null;
    const yieldTurn = () =>
      new Promise<void>((resolve) => setTimeout(resolve, 0));
    const update = (article: Article | null) => {
      latest = article;
      generation++;
      if (running) return;
      running = true;
      void (async () => {
        try {
          for (;;) {
            // Coalesce work before parsing and allow heartbeat/content events between calculations.
            await yieldTurn();
            const g = generation,
              article = latest;
            const count = article ? wordCount(parse(article.body)) : null;
            await yieldTurn();
            if (g !== generation) continue;
            ctx.ui.setStatus(
              'count',
              count === null
                ? null
                : { text: messages.wordCount(count.toLocaleString('en-US')) },
            );
            break;
          }
        } finally {
          running = false;
        }
      })();
    };
    ctx.workspace.onDidChangeContent(update);
    ctx.workspace.onDidChangeCurrent(async () => {
      const g = ++generation;
      const article = await ctx.workspace.getCurrentContent();
      if (g === generation) update(article);
    });
    const g = generation;
    const article = await ctx.workspace.getCurrentContent();
    if (g === generation) update(article);
  },
});
