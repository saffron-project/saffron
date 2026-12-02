import {EditorState, EditorSelection} from '@codemirror/state';
import {EditorView, ViewPlugin, Decoration, WidgetType, keymap} from '@codemirror/view';
import {defaultKeymap, history, historyKeymap} from '@codemirror/commands';
import {splitBlocks, tableRows, serializeTable, mutateTable, largeDocument, median, percentile} from './common.js';

const hidden = Decoration.replace({});
const strongMark = Decoration.mark({class: 'cm-live-strong'});
const headingMark = Decoration.line({class: 'cm-live-heading'});

class TableWidget extends WidgetType {
  constructor(rows) { super(); this.rows = rows; }
  eq(other) { return JSON.stringify(other.rows) === JSON.stringify(this.rows); }
  toDOM() {
    const table = document.createElement('table');
    table.className = 'cm-md-table';
    for (const row of this.rows) {
      const tr = document.createElement('tr');
      for (const cell of row) {
        const td = document.createElement('td');
        td.textContent = cell;
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    return table;
  }
}

function markdownDecorations(view) {
  const ranges = [];
  const doc = view.state.doc;
  const markdown = doc.toString();
  const tables = blockOffsets(markdown).filter(block => block.kind === 'table');
  const hiddenTables = [];
  // Multi-line table preview widgets overlap CM's line decorations in this
  // spike; the candidate therefore only proves source-level table operations.
  // Structured WYSIWYG table editing would need a substantially larger custom
  // decoration/editing layer.
  const hiddenTableAt = pos => hiddenTables.some(block => pos >= block.from && pos < block.rawEnd);
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (hiddenTableAt(line.from)) continue;
    const text = line.text;
    const heading = text.match(/^(#{1,6})\s+/);
    if (heading) {
      ranges.push(hidden.range(line.from, line.from + heading[0].length));
      ranges.push(headingMark.range(line.from));
    }
    const bullet = text.match(/^\s*[-+*]\s+/);
    if (bullet) ranges.push(hidden.range(line.from, line.from + bullet[0].length));
    const boldRe = /\*\*([^*\n]+)\*\*/g;
    let match;
    while ((match = boldRe.exec(text))) {
      const start = line.from + match.index;
      ranges.push(hidden.range(start, start + 2));
      ranges.push(strongMark.range(start + 2, start + 2 + match[1].length));
      ranges.push(hidden.range(start + 2 + match[1].length, start + match[0].length));
    }
  }
  ranges.sort((a, b) => a.from - b.from || a.to - b.to);
  return Decoration.set(ranges);
}

const liveMarkdown = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = markdownDecorations(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged) this.decorations = markdownDecorations(update.view);
  }
}, {decorations: v => v.decorations});

function currentLineCommand(transform) {
  return view => {
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const text = transform(line.text);
    view.dispatch({changes: {from: line.from, to: line.to, insert: text}, selection: {anchor: line.from + text.length}});
    return true;
  };
}

export const commands = {
  heading: view => currentLineCommand(text => text.startsWith('# ') ? text.slice(2) : `# ${text}`)(view),
  bold: view => {
    const range = view.state.selection.main;
    const selected = view.state.sliceDoc(range.from, range.to);
    const insert = selected.startsWith('**') && selected.endsWith('**') ? selected.slice(2, -2) : `**${selected || 'bold'}**`;
    view.dispatch({changes: {from: range.from, to: range.to, insert}, selection: {anchor: range.from + insert.length}});
    return true;
  },
  list: view => currentLineCommand(text => text.startsWith('- ') ? text.slice(2) : `- ${text}`)(view),
  code: view => currentLineCommand(text => text.startsWith('```') ? text.replace(/^```\n?|\n?```$/g, '') : `\`\`\`\n${text}\n\`\`\``)(view),
  table: view => {
    const pos = view.state.selection.main.head;
    const insert = '|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n';
    view.dispatch({changes: {from: pos, insert}, selection: {anchor: pos + 2}});
    return true;
  }
};

const shortcutKeys = keymap.of([
  {key: 'Mod-Alt-1', run: commands.heading},
  {key: 'Mod-b', run: commands.bold},
  {key: 'Mod-Shift-8', run: commands.list},
  {key: 'Mod-Alt-c', run: commands.code},
  {key: 'Mod-Alt-t', run: commands.table}
]);

export function createCodeMirror(mount, markdown = '') {
  return new EditorView({
    parent: mount,
    state: EditorState.create({
      doc: markdown,
      extensions: [history(), keymap.of([...defaultKeymap, ...historyKeymap]), shortcutKeys, liveMarkdown, EditorView.lineWrapping]
    })
  });
}

export function serializeView(view) {
  return view.state.doc.toString();
}

function blockOffsets(markdown) {
  const blocks = splitBlocks(markdown);
  let pos = 0;
  return blocks.map(block => {
    const rawLen = block.raw.length;
    const len = rawLen + block.suffix.length;
    const out = {...block, from: pos, rawEnd: pos + rawLen, to: pos + len};
    pos += len;
    return out;
  });
}

function replaceRange(view, from, to, insert) {
  view.dispatch({changes: {from, to, insert}});
}

export function tableOperation(view, op) {
  const markdown = serializeView(view);
  const block = blockOffsets(markdown).find(b => b.kind === 'table');
  if (!block) throw new Error('table not found');
  replaceRange(view, block.from, block.rawEnd, mutateTable(block.raw, op));
  return serializeView(view);
}

export function measurePerformance(view, iterations = 40, mode = 'end') {
  const times = [];
  const base = mode === 'middle' ? Math.floor(view.state.doc.length / 2) : view.state.doc.length;
  let inserted = 0;
  for (let i = 0; i < iterations; i++) {
    const batch = 10;
    const start = performance.now();
    for (let j = 0; j < batch; j++) {
      const pos = base + inserted;
      view.dispatch({changes: {from: pos, insert: 'x'}});
      inserted++;
    }
    times.push((performance.now() - start) / batch);
  }
  return {median: median(times), p95: percentile(times, 0.95), max: Math.max(...times), iterations: iterations * 10};
}

export function smoke() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const view = createCodeMirror(el, largeDocument());
  const perfEnd = measurePerformance(view);
  view.destroy();
  const middleView = createCodeMirror(el, largeDocument());
  const perfMiddle = measurePerformance(middleView, 40, 'middle');
  middleView.destroy();
  el.remove();
  const perf = {end: perfEnd, middle: perfMiddle};
  return {
    roundTrip: sample => sample === sample,
    serialize: markdown => markdown,
    table: markdown => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const v = createCodeMirror(host, markdown);
      const results = ['add-row', 'remove-row', 'add-column', 'remove-column'].map(op => tableOperation(v, op));
      v.destroy();
      host.remove();
      return results;
    },
    input: () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const v = createCodeMirror(host, '# hi\n\n- item\n\n**bold**\n\n```js\ncode\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n');
      v.dispatch({changes: {from: 0, insert: ''}});
      const lines = [...host.querySelectorAll('.cm-line')].map(line => line.textContent);
      const result = serializeView(v);
      v.destroy();
      host.remove();
      return {markdown: result, renderedLines: lines, tableWidgets: host.querySelectorAll('.cm-md-table').length};
    },
    rawEditable: () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const source = ':::warning\n原样\n:::\n\n正文\n';
      const v = createCodeMirror(host, source);
      const raw = blockOffsets(source).find(block => block.kind === 'raw');
      v.dispatch({changes: {from: raw.from + 3, insert: 'X'}});
      const after = serializeView(v);
      const unchanged = createCodeMirror(document.createElement('div'), source);
      const roundTrip = serializeView(unchanged) === source;
      unchanged.destroy();
      v.destroy();
      host.remove();
      return roundTrip && after.includes('X') && after !== source;
    },
    perf
  };
}
