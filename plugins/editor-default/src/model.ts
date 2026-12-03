import { parse } from '@saffron/markdown';
import { type Mark, type Node as PMNode, Schema } from 'prosemirror-model';

const preserved = {
  raw: { default: null },
  suffix: { default: '\n\n' },
  semantic: { default: null },
};
export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: { group: 'inline' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: preserved,
      toDOM: () => ['p', 0],
      parseDOM: [{ tag: 'p' }],
    },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { ...preserved, level: { default: 1 } },
      toDOM: (n) => ['h' + n.attrs.level, 0],
    },
    blockquote: {
      group: 'block',
      content: 'block+',
      attrs: preserved,
      toDOM: () => ['blockquote', 0],
    },
    bullet_list: {
      group: 'block',
      content: 'list_item+',
      attrs: preserved,
      toDOM: () => ['ul', 0],
    },
    ordered_list: {
      group: 'block',
      content: 'list_item+',
      attrs: { ...preserved, start: { default: 1 } },
      toDOM: (n) => ['ol', { start: n.attrs.start }, 0],
    },
    list_item: {
      content: 'paragraph block*',
      attrs: { checked: { default: null } },
      toDOM: (n) => [
        'li',
        n.attrs.checked === null
          ? {}
          : { 'data-checked': String(n.attrs.checked) },
        0,
      ],
    },
    code_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      attrs: { ...preserved, lang: { default: '' } },
      toDOM: (n) => ['pre', { 'data-language': n.attrs.lang }, ['code', 0]],
    },
    rawBlock: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      attrs: preserved,
      toDOM: () => ['pre', { class: 'raw-block' }, 0],
    },
    horizontal_rule: { group: 'block', attrs: preserved, toDOM: () => ['hr'] },
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      toDOM: () => ['br'],
    },
    image: {
      inline: true,
      group: 'inline',
      attrs: {
        src: { default: '' },
        alt: { default: '' },
        title: { default: null },
        reference: { default: null },
        referenceType: { default: null },
      },
      toDOM: (n) => ['img', { src: n.attrs.src, alt: n.attrs.alt }],
    },
    raw_inline: {
      inline: true,
      group: 'inline',
      content: 'text*',
      marks: '',
      toDOM: () => ['span', { class: 'markdown-template' }, 0],
    },
    table: {
      group: 'block',
      content: 'table_row+',
      tableRole: 'table',
      isolating: true,
      attrs: preserved,
      toDOM: () => ['table', ['tbody', 0]],
    },
    table_row: {
      content: 'table_cell+',
      tableRole: 'row',
      toDOM: () => ['tr', 0],
    },
    table_cell: {
      content: 'inline*',
      tableRole: 'cell',
      isolating: true,
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        colwidth: { default: null },
        align: { default: null },
      },
      toDOM: (n) => [
        'td',
        { style: n.attrs.align ? 'text-align:' + n.attrs.align : null },
        0,
      ],
    },
  },
  marks: {
    strong: { toDOM: () => ['strong', 0], parseDOM: [{ tag: 'strong' }] },
    em: { toDOM: () => ['em', 0], parseDOM: [{ tag: 'em' }] },
    strike: { toDOM: () => ['del', 0], parseDOM: [{ tag: 'del' }] },
    code: { code: true, toDOM: () => ['code', 0], parseDOM: [{ tag: 'code' }] },
    link: {
      attrs: {
        href: {},
        title: { default: null },
        reference: { default: null },
        referenceType: { default: null },
      },
      inclusive: false,
      toDOM: (m) => ['a', { href: m.attrs.href, title: m.attrs.title }, 0],
    },
  },
});
interface Definition {
  url: string;
  title?: string | null;
}
function inline(
  nodes: any[],
  definitions: Map<string, Definition>,
  marks: readonly Mark[] = [],
): PMNode[] {
  return nodes.flatMap((n) => {
    if (n.type === 'text' || n.type === 'html')
      return n.value ? [schema.text(n.value, marks)] : [];
    if (n.type === 'inlineCode')
      return [schema.text(n.value, [...marks, schema.marks.code.create()])];
    if (n.type === 'break') return [schema.nodes.hard_break.create()];
    const definition = n.identifier
      ? definitions.get(n.identifier.toLowerCase())
      : undefined;
    if (n.type === 'image' || n.type === 'imageReference')
      return [
        schema.nodes.image.create({
          src: n.url ?? definition?.url ?? '',
          alt: n.alt,
          title: n.title ?? definition?.title,
          reference: n.identifier ?? null,
          referenceType: n.referenceType ?? null,
        }),
      ];
    const key = (
      {
        strong: 'strong',
        emphasis: 'em',
        delete: 'strike',
        link: 'link',
        linkReference: 'link',
      } as Record<string, string>
    )[n.type];
    return key
      ? inline(n.children, definitions, [
          ...marks,
          schema.marks[key].create(
            key === 'link'
              ? {
                  href: n.url ?? definition?.url ?? '',
                  title: n.title ?? definition?.title,
                  reference: n.identifier ?? null,
                  referenceType: n.referenceType ?? null,
                }
              : undefined,
          ),
        ])
      : n.children
        ? inline(n.children, definitions, marks)
        : n.value
          ? [schema.text(n.value, marks)]
          : [];
  });
}
function block(
  n: any,
  body: string,
  definitions: Map<string, Definition>,
): PMNode {
  const N = schema.nodes;
  switch (n.type) {
    case 'paragraph':
      return N.paragraph.create(null, inline(n.children, definitions));
    case 'heading':
      return N.heading.create(
        { level: n.depth },
        inline(n.children, definitions),
      );
    case 'code':
      return N.code_block.create(
        { lang: n.lang || '' },
        n.value ? schema.text(n.value) : null,
      );
    case 'thematicBreak':
      return N.horizontal_rule.create();
    case 'blockquote':
      return N.blockquote.create(
        null,
        n.children.map((x: any) => block(x, body, definitions)),
      );
    case 'list':
      return (n.ordered ? N.ordered_list : N.bullet_list).create(
        { start: n.start || 1 },
        n.children.map((x: any) =>
          N.list_item.create(
            { checked: x.checked ?? null },
            x.children.map((b: any) => block(b, body, definitions)),
          ),
        ),
      );
    case 'table':
      return N.table.create(
        null,
        n.children.map((r: any) =>
          N.table_row.create(
            null,
            r.children.map((c: any, i: number) =>
              N.table_cell.create(
                { align: n.align?.[i] },
                inline(c.children, definitions),
              ),
            ),
          ),
        ),
      );
    default: {
      const raw = body.slice(
        n.position?.start.offset ?? 0,
        n.position?.end.offset ?? body.length,
      );
      return N.rawBlock.create(null, raw ? schema.text(raw) : null);
    }
  }
}
export function parseDocument(body: string): PMNode {
  const tree = parse(body);
  const definitions = new Map<string, Definition>();
  for (const node of tree.children)
    if (node.type === 'definition')
      definitions.set(node.identifier.toLowerCase(), node);
  const nodes: PMNode[] = [];
  let prefix = 0;
  for (let i = 0; i < tree.children.length; i++) {
    const n = tree.children[i],
      start = n.position?.start.offset ?? prefix,
      end = n.position?.end.offset ?? body.length,
      next = tree.children[i + 1]?.position?.start.offset ?? body.length;
    const raw = body.slice(start, end);
    let node = block(n, body, definitions);
    if (i === 0 && start > 0)
      nodes.push(
        schema.nodes.rawBlock.create(
          {
            raw: body.slice(0, start),
            suffix: '',
            semantic: body.slice(0, start),
          },
          schema.text(body.slice(0, start)),
        ),
      );
    node = node.type.create(
      {
        ...node.attrs,
        raw,
        suffix: body.slice(end, next),
        semantic: serializeBlock(node),
      },
      node.content,
      node.marks,
    );
    nodes.push(node);
    prefix = next;
  }
  return schema.nodes.doc.create(
    null,
    nodes.length
      ? nodes
      : body
        ? [
            schema.nodes.rawBlock.create(
              { raw: body, suffix: '', semantic: body },
              schema.text(body),
            ),
          ]
        : [
            schema.nodes.paragraph.create({
              raw: '',
              suffix: '',
              semantic: '',
            }),
          ],
  );
}
function escapeText(s: string) {
  return s.replace(/([\\`*_[\]~])/g, '\\$1');
}
export function codeSpan(value: string): string {
  const fence = '`'.repeat(
    Math.max(0, ...(value.match(/`+/g) || []).map((x) => x.length)) + 1,
  );
  const pad =
    /^`|`$/.test(value) || (/^ .* $/.test(value) && value.trim() !== '')
      ? ' '
      : '';
  return fence + pad + value + pad + fence;
}
function destination(url: string) {
  return (
    '<' +
    url
      .replace(/\\/g, '\\\\')
      .replace(/</g, '\\<')
      .replace(/>/g, '\\>')
      .replace(/\n/g, '%0A') +
    '>'
  );
}
function titleText(title: unknown) {
  return title == null
    ? ''
    : ' "' +
        String(title)
          .replace(/\\/g, '\\\\')
          .replace(/"/g, '\\"')
          .replace(/\n/g, '\n') +
        '"';
}
function reference(label: string, attrs: Record<string, any>) {
  const id = String(attrs.reference).replace(/([\\[\]])/g, '\\$1');
  return (
    '[' +
    label +
    ']' +
    (attrs.referenceType === 'shortcut' &&
    label.toLowerCase() === String(attrs.reference).toLowerCase()
      ? ''
      : attrs.referenceType === 'collapsed' &&
          label.toLowerCase() === String(attrs.reference).toLowerCase()
        ? '[]'
        : '[' + id + ']')
  );
}
function content(n: PMNode): string {
  let out = '';
  let linkRun: { mark: Mark; text: string } | undefined;
  const flush = () => {
    if (!linkRun) return;
    const { mark, text } = linkRun;
    out += mark.attrs.reference
      ? reference(text, mark.attrs)
      : `[${text}](${destination(mark.attrs.href)}${titleText(mark.attrs.title)})`;
    linkRun = undefined;
  };
  n.forEach((c) => {
    let value = c.isText
      ? c.marks.some((m) => m.type.name === 'code')
        ? codeSpan(c.text || '')
        : escapeText(c.text || '')
      : c.type.name === 'image'
        ? c.attrs.reference
          ? '!' + reference(escapeText(c.attrs.alt), c.attrs)
          : `![${escapeText(c.attrs.alt)}](${destination(c.attrs.src)}${titleText(c.attrs.title)})`
        : c.type.name === 'raw_inline'
          ? c.textContent
          : c.type.name === 'hard_break'
            ? '  \n'
            : serializeBlock(c);
    for (const mark of c.marks) {
      const delimiter = (
        { strong: '**', em: '*', strike: '~~' } as Record<string, string>
      )[mark.type.name];
      if (delimiter) value = delimiter + value + delimiter;
    }
    const link = c.marks.find((m) => m.type.name === 'link');
    if (link) {
      if (linkRun && !linkRun.mark.eq(link)) flush();
      if (linkRun) linkRun.text += value;
      else linkRun = { mark: link, text: value };
    } else {
      flush();
      out += value;
    }
  });
  flush();
  return out;
}
export function serializeBlock(n: PMNode): string {
  switch (n.type.name) {
    case 'paragraph':
      return content(n);
    case 'heading':
      return '#'.repeat(n.attrs.level) + ' ' + content(n);
    case 'rawBlock':
      return n.textContent;
    case 'code_block': {
      const fence = '`'.repeat(
        Math.max(
          2,
          ...(n.textContent.match(/`+/g) || []).map((x) => x.length),
        ) + 1,
      );
      return fence + n.attrs.lang + '\n' + n.textContent + '\n' + fence;
    }
    case 'horizontal_rule':
      return '---';
    case 'blockquote': {
      const s: string[] = [];
      n.forEach((c) => {
        s.push(serializeBlock(c));
      });
      return s
        .join('\n\n')
        .split('\n')
        .map((l) => '> ' + l)
        .join('\n');
    }
    case 'bullet_list':
    case 'ordered_list': {
      const s: string[] = [];
      n.forEach((c, _, i) => {
        const parts: string[] = [];
        c.forEach((b) => {
          parts.push(serializeBlock(b));
        });
        const lead = n.type.name === 'ordered_list' ? `${i + 1}. ` : '- ';
        const task =
          c.attrs.checked === null ? '' : `[${c.attrs.checked ? 'x' : ' '}] `;
        s.push(lead + task + parts.join('\n\n').replace(/\n/g, '\n  '));
      });
      return s.join('\n');
    }
    case 'table': {
      const rows: string[][] = [];
      n.forEach((r) => {
        const cells: string[] = [];
        r.forEach((c) => {
          cells.push(content(c).replace(/\|/g, '\\|'));
        });
        rows.push(cells);
      });
      const align: string[] = [];
      n.firstChild?.forEach((c) => {
        align.push(
          c.attrs.align === 'center'
            ? ':---:'
            : c.attrs.align === 'right'
              ? '---:'
              : ':---',
        );
      });
      rows.splice(1, 0, align);
      return rows.map((r) => '| ' + r.join(' | ') + ' |').join('\n');
    }
    default:
      return content(n);
  }
}
const cache = new WeakMap<PMNode, { text: string; edited: boolean }>();
export function serializeDocument(doc: PMNode): string {
  let out = '';
  doc.forEach((node, _, index) => {
    let entry = cache.get(node);
    if (!entry) {
      const semantic = serializeBlock(node),
        edited = node.attrs.raw === null || semantic !== node.attrs.semantic;
      entry = { text: edited ? semantic : node.attrs.raw, edited };
      cache.set(node, entry);
    }
    let suffix = node.attrs.suffix ?? '\n\n';
    if (index < doc.childCount - 1) {
      const next = doc.child(index + 1);
      const nextChanged =
        next.attrs.raw === null ||
        next.attrs.raw === node.attrs.raw ||
        entry.edited;
      if (
        nextChanged &&
        node.type.name !== 'rawBlock' &&
        !/\n[ \t]*\n/.test(suffix)
      )
        suffix = '\n\n';
    } else if (entry.edited) {
      suffix = node.attrs.raw === null ? '\n' : suffix || '\n';
    }
    out += entry.text + suffix;
  });
  return out;
}
