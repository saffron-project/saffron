import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const corpus = fileURLToPath(
  new URL('../../../testdata/markdown/', import.meta.url),
);

import { images, parse, toHtml, wordCount } from './index.js';

describe('Markdown contract', () => {
  it('counts only specified scripts and visible text', () => {
    expect(wordCount(parse('Saffron 是写作工具，v2 版本。'))).toBe(9);
    expect(
      wordCount(
        parse(
          '![excluded words](x) [hello](https://excluded) `abc123`\n\n<div>ignored</div>\n\nЖ é 한글 あいう',
        ),
      ),
    ).toBe(7);
  });
  it('resolves mixed image references in source order without mutating the tree', () => {
    const tree = parse('![a][x] ![b](b.png) ![none][z]\n\n[x]: a.png');
    const before = structuredClone(tree);
    expect(images(tree).map((i) => i.url)).toEqual(['a.png', 'b.png']);
    expect(toHtml(tree, { rewriteImage: (u) => 'new/' + u })).toContain(
      'src="new/a.png"',
    );
    expect(tree).toEqual(before);
  });
  it('keeps raw HTML, disabled tasks, styles, code and ordinary links', () => {
    const tree = parse(
      '# Heading\n\n**bold** *italic* ~~gone~~ [site](a.png)\n\n- [x] task\n\n| a | b |\n| :- | -: |\n| c | d |\n\n```js\nconst x=1\n```\n\n<div>raw</div>',
    );
    const html = toHtml(tree, {
      rewriteImage: (u) => 'rewrite/' + u,
      inlineStyles: { th: 'border:1px solid' },
    });
    expect(html).toContain('disabled');
    expect(html).toContain('text-align:left;border:1px solid');
    expect(html).toContain('language-js');
    expect(html).toContain('href="a.png"');
    expect(html).toContain('<div>raw</div>');
    expect(html).toMatchSnapshot();
  });
  it('retains corpus source positions including unknown syntax', () => {
    for (const file of readdirSync(corpus).filter((p) => p.endsWith('.md'))) {
      const source = readFileSync(corpus + file, 'utf8');
      const tree = parse(source);
      for (const block of tree.children) {
        const raw = source.slice(
          block.position!.start.offset,
          block.position!.end.offset,
        );
        expect(raw.length).toBeGreaterThan(0);
      }
      expect(() => toHtml(tree)).not.toThrow();
    }
  });
  it('does not enable GitHub footnotes or math extensions', () => {
    const tree = parse('Hi [^a] $x$\n\n[^a]: footnote');
    expect(JSON.stringify(tree)).not.toContain('footnoteReference');
    expect(JSON.stringify(tree)).not.toContain('footnoteDefinition');
    expect(toHtml(tree)).not.toContain('data-footnote');
  });
  it('counts 100k characters within 300ms', () => {
    const start = performance.now();
    expect(wordCount(parse('中'.repeat(100000)))).toBe(100000);
    expect(performance.now() - start).toBeLessThan(300);
  });
});
