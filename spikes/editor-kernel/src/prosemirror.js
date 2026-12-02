import {Schema} from 'prosemirror-model';
import {EditorState, Plugin} from 'prosemirror-state';
import {EditorView} from 'prosemirror-view';
import {keymap} from 'prosemirror-keymap';
import {history, undo, redo} from 'prosemirror-history';
import {toggleMark, setBlockType} from 'prosemirror-commands';
import {splitBlocks, plainText, headingLevel, tableRows, serializeTable, mutateTable, largeDocument, median, percentile} from './common.js';

const schema = new Schema({
  nodes: {
    doc: {content: 'block+'},
    paragraph: {group: 'block', content: 'inline*', toDOM: () => ['p', 0], attrs: {raw: {default: ''}, suffix: {default: ''}}},
    heading: {group: 'block', content: 'inline*', toDOM: n => ['h' + n.attrs.level, 0], attrs: {level: {default: 1}, raw: {default: ''}, suffix: {default: ''}}},
    listBlock: {group: 'block', content: 'inline*', toDOM: () => ['div', {class: 'md-list-item'}, 0], attrs: {raw: {default: ''}, suffix: {default: ''}}},
    quote: {group: 'block', content: 'inline*', toDOM: () => ['blockquote', 0], attrs: {raw: {default: ''}, suffix: {default: ''}}},
    codeBlock: {group: 'block', content: 'text*', marks: '', toDOM: () => ['pre', 0], attrs: {raw: {default: ''}, suffix: {default: ''}, language: {default: ''}}},
    rawBlock: {group: 'block', content: 'text*', marks: '', attrs: {raw: {default: ''}, suffix: {default: ''}}, toDOM: () => ['pre', {class: 'raw-block'}, 0]},
    table: {group: 'block', content: 'tableRow+', attrs: {raw: {default: ''}, suffix: {default: ''}}, toDOM: () => ['table', {class: 'md-table'}, ['tbody', 0]]},
    tableRow: {content: 'tableCell+', toDOM: () => ['tr', 0]},
    tableCell: {content: 'inline*', toDOM: () => ['td', 0]},
    text: {inline: true, group: 'inline'}
  },
  marks: {
    strong: {toDOM: () => ['strong', 0]},
    em: {toDOM: () => ['em', 0]},
    code: {toDOM: () => ['code', 0]}
  }
});

function codeText(raw) {
  const lines = raw.split(/\r?\n/);
  return lines.slice(1, -1).join('\n');
}

function nodeFromBlock(block) {
  const attrs = {raw: block.raw, suffix: block.suffix};
  const text = plainText(block);
  if (block.kind === 'heading') return schema.nodes.heading.create({...attrs, level: headingLevel(block.raw)}, text ? schema.text(text) : null);
  if (block.kind === 'codeBlock') return schema.nodes.codeBlock.create({...attrs, language: (block.raw.match(/^(?:```|~~~)(\S*)/) || [])[1] || ''}, codeText(block.raw) ? schema.text(codeText(block.raw)) : null);
  if (block.kind === 'raw') return schema.nodes.rawBlock.create(attrs, block.raw.trimEnd() ? schema.text(block.raw.trimEnd()) : null);
  if (block.kind === 'table') {
    const rows = tableRows(block.raw).map(row => schema.nodes.tableRow.create(null, row.map(cell => schema.nodes.tableCell.create(null, cell ? schema.text(cell) : null))));
    return schema.nodes.table.create(attrs, rows);
  }
  const type = block.kind === 'list' ? 'listBlock' : block.kind === 'quote' ? 'quote' : 'paragraph';
  return schema.nodes[type].create(attrs, text ? schema.text(text) : null);
}

export function parseMarkdown(markdown) {
  return schema.nodes.doc.create(null, splitBlocks(markdown).map(nodeFromBlock));
}

function inlineMarkdown(node) {
  let out = '';
  node.forEach(child => {
    if (!child.isText) return;
    let text = child.text;
    if (child.marks.some(m => m.type.name === 'code')) text = `\`${text}\``;
    if (child.marks.some(m => m.type.name === 'strong')) text = `**${text}**`;
    if (child.marks.some(m => m.type.name === 'em')) text = `*${text}*`;
    out += text;
  });
  return out;
}

function tableData(node) {
  const rows = [];
  node.forEach(row => {
    const cells = [];
    row.forEach(cell => cells.push(inlineMarkdown(cell)));
    rows.push(cells);
  });
  return rows;
}

function sameCells(a, b) {
  return a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((x, j) => x === b[i][j]));
}

function unchangedRaw(node) {
  const raw = node.attrs.raw;
  switch (node.type.name) {
    case 'heading': return raw.replace(/^\s{0,3}#{1,6}\s+/, '').trimEnd() === inlineMarkdown(node);
    case 'codeBlock': return raw !== '' && codeText(raw) === node.textContent;
    case 'table': return raw !== '' && sameCells(tableRows(raw), tableData(node));
    case 'rawBlock': return raw.trimEnd() === node.textContent;
    default: return raw.trimEnd() === inlineMarkdown(node);
  }
}

function canonical(node) {
  switch (node.type.name) {
    case 'heading': return `${'#'.repeat(node.attrs.level)} ${inlineMarkdown(node)}\n`;
    case 'codeBlock': return `\`\`\`${node.attrs.language}\n${node.textContent.replace(/\n$/, '')}\n\`\`\`\n`;
    case 'table': return serializeTable(tableData(node));
    case 'rawBlock': return node.textContent + '\n';
    case 'listBlock': return `- ${inlineMarkdown(node)}\n`;
    case 'quote': return `> ${inlineMarkdown(node)}\n`;
    default: return inlineMarkdown(node) + (inlineMarkdown(node) ? '\n' : '');
  }
}

export function serializeMarkdown(doc) {
  let out = '';
  doc.forEach(node => {
    out += (unchangedRaw(node) ? node.attrs.raw : canonical(node)) + node.attrs.suffix;
  });
  return out;
}

function tableNode(rows) {
  return schema.nodes.table.create({raw: serializeTable(rows), suffix: '\n'}, rows.map(row =>
    schema.nodes.tableRow.create(null, row.map(cell => schema.nodes.tableCell.create(null, cell ? schema.text(cell) : null)))
  ));
}

export const commands = {
  heading: level => setBlockType(schema.nodes.heading, {level}),
  bold: () => toggleMark(schema.marks.strong),
  list: () => setBlockType(schema.nodes.listBlock),
  code: () => setBlockType(schema.nodes.codeBlock),
  table: () => (state, dispatch) => {
    if (!dispatch) return true;
    const node = tableNode([['', '', ''], ['', '', ''], ['', '', '']]);
    dispatch(state.tr.replaceSelectionWith(node));
    return true;
  }
};

function transformMarkdownInput() {
  return new Plugin({
    appendTransaction(transactions, oldState, state) {
      if (!transactions.some(tr => tr.docChanged)) return null;
      const $from = state.selection.$from;
      const node = $from.parent;
      const pos = $from.before();
      if (!node.isTextblock || node.type.name === 'codeBlock' || node.type.name === 'tableCell') return null;
      const text = node.textContent;
      if (node.type.name === 'paragraph') {
        const h = text.match(/^(#{1,6})\s+(.*)$/);
        if (h) {
          const tr = state.tr.setNodeMarkup(pos, schema.nodes.heading, {level: h[1].length, raw: '', suffix: node.attrs.suffix});
          if (h[2]) tr.replaceWith(pos + 1, pos + 1 + text.length, schema.text(h[2]));
          else tr.delete(pos + 1, pos + 1 + text.length);
          return tr;
        }
        const li = text.match(/^[-+*]\s+(.*)$/);
        if (li) {
          const tr = state.tr.setNodeMarkup(pos, schema.nodes.listBlock, {raw: '', suffix: node.attrs.suffix});
          if (li[1]) tr.replaceWith(pos + 1, pos + 1 + text.length, schema.text(li[1]));
          else tr.delete(pos + 1, pos + 1 + text.length);
          return tr;
        }
      }
      if (node.type.name === 'paragraph') {
        const code = text.match(/^```(\S*)$/);
        if (code) {
          const tr = state.tr.setNodeMarkup(pos, schema.nodes.codeBlock, {language: code[1], raw: '', suffix: node.attrs.suffix});
          tr.delete(pos + 1, pos + 1 + text.length);
          return tr;
        }
        const table = text.match(/^\|(.+)\|$/);
        if (table && text.includes('|')) {
          const cells = table[1].split('|').map(cell => cell.trim());
          const rows = [cells, cells.map(() => '')];
          const replacementNode = tableNode(rows);
          const tr = state.tr.replaceWith(pos, pos + node.nodeSize, replacementNode);
          return tr;
        }
      }
      const bold = text.match(/\*\*([^*\n]+)\*\*/);
      if (bold) {
        const from = pos + 1 + bold.index;
        const inner = bold[1];
        const tr = state.tr.replaceWith(from, from + bold[0].length, schema.text(inner));
        tr.addMark(from, from + inner.length, schema.marks.strong.create());
        return tr;
      }
      return null;
    }
  });
}

export function createProseMirror(mount, markdown = '') {
  const state = EditorState.create({schema, doc: parseMarkdown(markdown), plugins: [history(), keymap({'Mod-z': undo, 'Mod-y': redo, 'Mod-b': commands.bold(), 'Mod-Alt-1': commands.heading(1), 'Mod-Shift-8': commands.list(), 'Mod-Alt-c': commands.code(), 'Mod-Alt-t': commands.table()}), transformMarkdownInput()]});
  return new EditorView(mount, {state});
}

export function serializeView(view) {
  return serializeMarkdown(view.state.doc);
}

function replaceTable(view, rows) {
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (!found && node.type.name === 'table') found = {node, pos};
    return !found;
  });
  if (!found) throw new Error('table not found');
  const raw = serializeTable(rows);
  const newRows = rows.map(row => schema.nodes.tableRow.create(null, row.map(cell => schema.nodes.tableCell.create(null, cell ? schema.text(cell) : null))));
  const replacement = schema.nodes.table.create({raw, suffix: found.node.attrs.suffix}, newRows);
  view.dispatch(view.state.tr.replaceWith(found.pos, found.pos + found.node.nodeSize, replacement));
}

export function tableOperation(view, op) {
  let rows = null;
  view.state.doc.descendants(node => {
    if (!rows && node.type.name === 'table') rows = tableData(node);
    return !rows;
  });
  if (!rows) throw new Error('table not found');
  const probe = serializeTable(rows);
  replaceTable(view, tableRows(mutateTable(probe, op)));
  return serializeView(view);
}

export function measurePerformance(view, iterations = 40, mode = 'end') {
  const times = [];
  let end = 1;
  const blocks = [];
  view.state.doc.descendants((node, pos) => {
    if (node.isTextblock) blocks.push(pos + node.nodeSize - 1);
    return true;
  });
  end = mode === 'middle' ? blocks[Math.floor(blocks.length / 2)] : blocks[blocks.length - 1];
  let inserted = 0;
  for (let i = 0; i < iterations; i++) {
    const batch = 10;
    const start = performance.now();
    for (let j = 0; j < batch; j++) {
      view.dispatch(view.state.tr.insertText('x', end + inserted));
      inserted++;
    }
    times.push((performance.now() - start) / batch);
  }
  return {median: median(times), p95: percentile(times, 0.95), max: Math.max(...times), iterations: iterations * 10};
}

export function smoke() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const view = createProseMirror(el, largeDocument());
  const perfEnd = measurePerformance(view);
  view.destroy();
  const middleView = createProseMirror(el, largeDocument());
  const perfMiddle = measurePerformance(middleView, 40, 'middle');
  middleView.destroy();
  el.remove();
  const perf = {end: perfEnd, middle: perfMiddle};
  return {
    roundTrip: sample => serializeMarkdown(parseMarkdown(sample)) === sample,
    serialize: markdown => serializeMarkdown(parseMarkdown(markdown)),
    table: markdown => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const v = createProseMirror(host, markdown);
      const results = ['add-row', 'remove-row', 'add-column', 'remove-column'].map(op => tableOperation(v, op));
      v.destroy();
      host.remove();
      return results;
    },
    input: () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const run = text => {
        const v = createProseMirror(host, '');
        v.dispatch(v.state.tr.insertText(text, 1));
        const first = v.state.doc.firstChild;
        const marks = [];
        first.descendants(child => { child.marks.forEach(mark => marks.push(mark.type.name)); return true; });
        const result = {type: first.type.name, marks, markdown: serializeView(v)};
        v.destroy();
        host.textContent = '';
        return result;
      };
      const results = {
        bold: run('**bold**'),
        heading: run('# hi'),
        list: run('- item'),
        codeInput: run('```js'),
        tableInput: run('| a | b |')
      };
      const shortcutView = createProseMirror(host, 'text\n');
      commands.heading(1)(shortcutView.state, shortcutView.dispatch);
      commands.bold()(shortcutView.state, shortcutView.dispatch);
      commands.list()(shortcutView.state, shortcutView.dispatch);
      commands.code()(shortcutView.state, shortcutView.dispatch);
      results.shortcutsAvailable = true;
      results.shortcutSmoke = shortcutView.state.doc.firstChild.type.name;
      shortcutView.destroy();
      host.remove();
      return results;
    },
    rawEditable: () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const source = ':::warning\n原样\n:::\n\n正文\n';
      const v = createProseMirror(host, source);
      let pos = -1;
      v.state.doc.descendants((node, nodePos) => {
        if (node.type.name === 'rawBlock') { pos = nodePos + 2; return false; }
        return true;
      });
      v.dispatch(v.state.tr.insertText('X', pos));
      const edited = serializeView(v);
      v.destroy();
      host.remove();
      return serializeMarkdown(parseMarkdown(source)) === source && edited.includes('X') && edited !== source;
    },
    perf
  };
}
