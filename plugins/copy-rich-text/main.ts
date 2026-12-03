import { definePlugin, type PluginContext, type PublishRequest } from '@saffron/plugin-api';
import { parse, images, toHtml } from '@saffron/markdown';
export const inlineStyles: Record<string,string> = {
 h1:'font-size:30px;font-weight:700',h2:'font-size:24px;font-weight:600',h3:'font-size:20px;font-weight:600',h4:'font-size:18px;font-weight:600',h5:'font-size:16px;font-weight:600',h6:'font-size:14px;font-weight:600',
 blockquote:'border-left:3px solid #888;padding-left:15px;color:#555',pre:'font-family:monospace;background:#f1f2f4;padding:15px',code:'font-family:monospace;background:#f1f2f4',table:'border-collapse:collapse',td:'border:1px solid #aaa;padding:5px 10px',th:'border:1px solid #aaa;padding:5px 10px;font-weight:700',ul:'padding-left:25px',ol:'padding-left:25px',img:'max-width:100%'
};
export function mimeType(path: string) {return ({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',avif:'image/avif'} as Record<string,string>)[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';}
export function base64(data: Uint8Array) { let result='';for(let i=0;i<data.length;i+=32768) result+=String.fromCharCode(...data.subarray(i,i+32768));return btoa(result); }
export async function copyArticle(ctx: PluginContext, {article}: PublishRequest) {
 const tree=parse(article.body), rewrites=new Map<string,string>();
 for(const {url} of images(tree)) {const path=ctx.workspace.resolve(article.path,url);if(path && !rewrites.has(url)) {const data=await ctx.workspace.readFile(path);rewrites.set(url,`data:${mimeType(path)};base64,${base64(data)}`);}}
 await ctx.clipboard.write({text:article.body,html:toHtml(tree,{inlineStyles,rewriteImage:url => rewrites.get(url) ?? url})});
 return {kind:'copied'} as const;
}
export default definePlugin({activate(ctx) {ctx.publish.registerTarget('copy-rich-text',{publish:req=>copyArticle(ctx,req)});}});
