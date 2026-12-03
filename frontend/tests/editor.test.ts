import { readdirSync, readFileSync } from 'node:fs';
import { Transform } from 'prosemirror-transform';
import { expect, it } from 'vitest';
import {
  parseDocument,
  schema,
  serializeDocument,
} from '../../plugins/editor-default/src/model';

for (const file of readdirSync('../testdata/markdown').filter((f) =>
  f.endsWith('.md'),
))
  it('round trips corpus bytes ' + file, () => {
    const body = readFileSync('../testdata/markdown/' + file, 'utf8');
    expect(serializeDocument(parseDocument(body))).toBe(body);
  });
it('changes only the edited block, preserving adjacent raw syntax and spacing', () => {
  const body = 'Heading\n=======\n\n\nFirst **bold**.\n\n<div>raw</div>\n';
  const doc = parseDocument(body);
  const tr = new Transform(doc).insert(2, schema.text('X'));
  const result = serializeDocument(tr.doc);
  expect(result).toContain('First **bold**.\n\n<div>raw</div>\n');
  expect(result).toContain('# HX');
});
it('retains whitespace-only files and paragraph boundaries after splitting', () => {
  for (const body of ['   \n\n\t\n', 'abc', 'abc\n']) {
    const doc = parseDocument(body);
    if (!body.trim()) {
      expect(serializeDocument(doc)).toBe(body);
      continue;
    }
    const tr = new Transform(doc).split(2);
    expect(serializeDocument(tr.doc)).toBe('a\n\nbc\n');
  }
});
it('preserves references, image titles and inline HTML when another part of a block changes', () => {
  const body =
    'hello [label][ref] ![alt][picture] ![img](one.png "title") <span>raw</span>\n\n[ref]: https://example.com "ref title"\n[picture]: image.png "picture title"\n';
  const doc = parseDocument(body),
    tr = new Transform(doc).insert(2, schema.text('X'));
  const out = serializeDocument(tr.doc);
  expect(out).toContain('[label][ref]');
  expect(out).toContain('![alt][picture]');
  expect(out).toContain('"title"');
  expect(out).toContain('<span>raw</span>');
  expect(out).toContain('[ref]: https://example.com "ref title"');
  const parsed = parseDocument(out);
  expect(parsed.firstChild?.textContent).toContain('label');
});
it('chooses unambiguous code fences and escapes image destinations and titles', () => {
  const code = schema.nodes.code_block.create(
    { lang: 'js' },
    schema.text('```\nvalue\n````'),
  );
  const inline = schema.nodes.paragraph.create(null, [
    schema.text('`a`', [schema.marks.code.create()]),
    schema.nodes.image.create({
      src: 'a(b)>c.png',
      alt: '[alt]',
      title: 'say "hello"',
    }),
  ]);
  const body = serializeDocument(schema.nodes.doc.create(null, [code, inline]));
  expect(body).toContain('`````js');
  const parsed = parseDocument(body);
  expect(parsed.firstChild?.textContent).toBe(code.textContent);
  expect(parsed.lastChild?.firstChild?.text).toBe('`a`');
  expect(parsed.lastChild?.lastChild?.attrs.src).toBe('a(b)>c.png');
  expect(parsed.lastChild?.lastChild?.attrs.title).toBe('say "hello"');
});
