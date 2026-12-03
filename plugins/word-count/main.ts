import { definePlugin, type Article } from '@saffron/plugin-api';
import { parse, wordCount } from '@saffron/markdown';
export default definePlugin({async activate(ctx) {
  let generation=0;
  const update = (article: Article | null) => { generation++; ctx.ui.setStatus('count',article ? {text:`${wordCount(parse(article.body)).toLocaleString('en-US')} 字`} : null); };
  ctx.workspace.onDidChangeContent(update);
  ctx.workspace.onDidChangeCurrent(async () => {const g=++generation;const article=await ctx.workspace.getCurrentContent();if(g===generation) update(article);});
  const g=generation;const article=await ctx.workspace.getCurrentContent();if(g===generation) update(article);
}});
