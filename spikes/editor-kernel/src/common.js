export function splitBlocks(markdown) {
  const lines = markdown.split(/(?<=\n)/);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const start = i;
    let kind = 'paragraph';
    const first = lines[i] || '';
    if (/^(```|~~~)/.test(first)) {
      const fence = first.match(/^(```|~~~)/)[1];
      i++;
      while (i < lines.length && !lines[i].startsWith(fence)) i++;
      if (i < lines.length) i++;
      kind = 'codeBlock';
    } else if (/^\s{0,3}#{1,6}\s/.test(first)) {
      i++;
      kind = 'heading';
    } else if (/^\s*\|.*\|\s*(?:\r?\n|$)/.test(first) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '')) {
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*(?:\r?\n|$)/.test(lines[i])) i++;
      kind = 'table';
    } else if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(first)) {
      i++;
      while (i < lines.length && /^\s*(?:[-+*]|\d+[.)])\s+|^\s{2,}\S/.test(lines[i]) && lines[i].trim()) i++;
      kind = 'list';
    } else if (/^\s*>/.test(first)) {
      i++;
      while (i < lines.length && /^\s*>/.test(lines[i])) i++;
      kind = 'quote';
    } else if (/^\s*(?::::|\{\{|<[A-Za-z!]|---\s*$)/.test(first)) {
      i++;
      while (i < lines.length && lines[i].trim()) i++;
      kind = 'raw';
    } else {
      i++;
      while (i < lines.length && lines[i].trim() && !/^\s{0,3}#{1,6}\s|^\s*(?:[-+*]|\d+[.)])\s+|^\s*>/.test(lines[i])) i++;
    }
    const rawEnd = i;
    while (i < lines.length && !lines[i].trim()) i++;
    const raw = lines.slice(start, rawEnd).join('');
    const suffix = lines.slice(rawEnd, i).join('');
    blocks.push({kind, raw, suffix});
  }
  if (!blocks.length) blocks.push({kind: 'paragraph', raw: '', suffix: ''});
  return blocks;
}

export function plainText(block) {
  if (block.kind === 'heading') return block.raw.replace(/^\s{0,3}#{1,6}\s+/, '').trimEnd();
  if (block.kind === 'table' || block.kind === 'codeBlock' || block.kind === 'raw') return '';
  return block.raw.trimEnd();
}

export function headingLevel(raw) {
  const m = raw.match(/^\s{0,3}(#{1,6})\s/);
  return m ? m[1].length : 1;
}

export function tableRows(raw) {
  return raw.trimEnd().split(/\r?\n/).map(line => {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(cell => cell.trim());
  }).filter((cells, index) => index !== 1);
}

export function serializeTable(rows) {
  const widths = [];
  for (const row of rows) row.forEach((cell, i) => widths[i] = Math.max(3, widths[i] || 0, cell.length));
  const fmt = row => `| ${row.map((cell, i) => cell.padEnd(widths[i])).join(' | ')} |\n`;
  const sep = `| ${widths.map(w => '-'.repeat(w)).join(' | ')} |\n`;
  return fmt(rows[0] || []) + sep + rows.slice(1).map(fmt).join('');
}

export function mutateTable(raw, op) {
  const rows = tableRows(raw);
  const cols = Math.max(1, ...rows.map(r => r.length));
  for (const row of rows) while (row.length < cols) row.push('');
  const at = Math.min(rows.length - 1, 1);
  if (op === 'add-row') rows.splice(at + 1, 0, Array(cols).fill('new'));
  if (op === 'remove-row' && rows.length > 1) rows.splice(at, 1);
  if (op === 'add-column') rows.forEach((r, i) => r.splice(Math.min(1, r.length), 0, i ? 'new' : 'New'));
  if (op === 'remove-column' && cols > 1) rows.forEach(r => r.splice(Math.min(1, r.length - 1), 1));
  return serializeTable(rows);
}

export const corpus = [
'# 标题\n\n第一段 **加粗** 与 `code`。\n\n- one\n- two\n\n',
'| A | B |\n| --- | --- |\n| 1 | 2 |\n\n结尾\n',
'```js\nconst x = 1;\n\nconsole.log(x)\n```\n\n之后\n',
':::warning\n自定义容器 **原样**\n:::\n\n# next\n',
'---\ntitle: Front matter\ntags: [a, b]\n---\n\n正文\n'
];

export function largeDocument(target = 100_000) {
  let out = '# 性能测试\n\n';
  let n = 0;
  while (out.length < target) {
    out += `## 第 ${n} 节\n\n这是一段用于测量输入延迟的中文文字。它包含 **加粗**、\`code\` 与普通 Markdown 标记。\n\n- item ${n}a\n- item ${n}b\n\n`;
    n++;
  }
  return out;
}

export function checkRoundTrip(parseSerialize) {
  return corpus.map((sample, i) => {
    const actual = parseSerialize(sample);
    return {name: `roundtrip-${i}`, pass: actual === sample, expected: sample.length, actual: actual.length};
  });
}

export function percentile(xs, p) {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
}

export function median(xs) {
  return percentile(xs, 0.5);
}
