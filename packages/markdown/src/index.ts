import type { Image, ImageReference, Root } from 'mdast';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

export type { Root } from 'mdast';
export interface HtmlOptions {
  rewriteImage?(url: string): string;
  inlineStyles?: Record<string, string>;
  untrusted?: boolean;
}
const parser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(function () {
    // remark-gfm includes GitHub footnotes; the MVP deliberately uses CommonMark here.
    const data = this.data();
    data.micromarkExtensions ??= [];
    data.micromarkExtensions.push({
      disable: {
        null: [
          'gfmFootnoteDefinition',
          'gfmFootnoteCall',
          'gfmPotentialFootnoteCall',
        ],
      },
    });
  });
export function parse(body: string): Root {
  return parser.parse(body) as Root;
}
function walk(node: any, visit: (n: any) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}
export function images(
  tree: Root,
): { node: Image | ImageReference; url: string }[] {
  const definitions = new Map<string, string>();
  walk(tree, (n) => {
    if (n.type === 'definition' && !definitions.has(n.identifier.toUpperCase()))
      definitions.set(n.identifier.toUpperCase(), n.url);
  });
  const result: { node: Image | ImageReference; url: string }[] = [];
  walk(tree, (n) => {
    const url =
      n.type === 'image'
        ? n.url
        : n.type === 'imageReference'
          ? definitions.get(n.identifier.toUpperCase())
          : undefined;
    if (url) result.push({ node: n, url });
  });
  return result;
}
// sanitize rewrites untrusted markdown (plugin READMEs): raw html nodes are
// dropped, links keep only http/https/mailto targets and degrade to their
// text otherwise, images keep only https targets and degrade to their alt
// text. Reference-style links and images resolve through definitions first.
function sanitize(tree: Root): Root {
  const copy = structuredClone(tree);
  const definitions = new Map<string, string>();
  walk(copy, (n) => {
    if (n.type === 'definition' && !definitions.has(n.identifier.toUpperCase()))
      definitions.set(n.identifier.toUpperCase(), n.url);
  });
  const okLink = (url?: string) => !!url && /^(https?:|mailto:)/i.test(url);
  const okImage = (url?: string) => !!url && /^https:/i.test(url);
  const fix = (node: any): void => {
    if (!node.children) return;
    const out: any[] = [];
    for (const child of node.children) {
      fix(child);
      if (child.type === 'html') continue;
      if (child.type === 'link' || child.type === 'linkReference') {
        const url =
          child.type === 'link'
            ? child.url
            : definitions.get((child.identifier || '').toUpperCase());
        if (!okLink(url)) {
          out.push(...(child.children ?? []));
          continue;
        }
        if (child.type === 'linkReference') {
          child.type = 'link';
          child.url = url;
          delete child.identifier;
          delete child.referenceType;
          delete child.label;
        }
      }
      if (child.type === 'image' || child.type === 'imageReference') {
        const url =
          child.type === 'image'
            ? child.url
            : definitions.get((child.identifier || '').toUpperCase());
        if (!okImage(url)) {
          if (child.alt) out.push({ type: 'text', value: child.alt });
          continue;
        }
        if (child.type === 'imageReference') {
          child.type = 'image';
          child.url = url;
          delete child.identifier;
          delete child.referenceType;
          delete child.label;
        }
      }
      out.push(child);
    }
    node.children = out;
  };
  fix(copy);
  return copy;
}
export function toHtml(tree: Root, opts: HtmlOptions = {}): string {
  const copy = opts.untrusted ? sanitize(tree) : structuredClone(tree);
  if (opts.rewriteImage) {
    for (const { node, url } of images(copy)) {
      if (node.type === 'image') node.url = opts.rewriteImage(url);
      else Object.assign(node, { type: 'image', url: opts.rewriteImage(url) });
    }
  }
  const processor = unified()
    .use(remarkRehype, { allowDangerousHtml: !opts.untrusted })
    .use(() => (root: any) => {
      walk(root, (n) => {
        if (n.type !== 'element') return;
        n.properties ??= {};
        if (n.properties.align) {
          n.properties.style = `text-align:${n.properties.align}`;
          delete n.properties.align;
        }
        const style = opts.inlineStyles?.[n.tagName];
        if (style)
          n.properties.style = [n.properties.style, style]
            .filter(Boolean)
            .join(';');
      });
    })
    .use(rehypeStringify, { allowDangerousHtml: !opts.untrusted });
  return processor.stringify(processor.runSync(copy));
}
export function wordCount(tree: Root): number {
  let count = 0;
  walk(tree, (n) => {
    if (['text', 'inlineCode', 'code'].includes(n.type))
      count += (
        n.value.match(
          /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\uF900-\uFAFF]|[a-zA-Z0-9]+/gu,
        ) ?? []
      ).length;
  });
  return count;
}
