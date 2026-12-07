import type { EditorHost, EditorInstance } from '@saffron/plugin-api';
import {
  baseKeymap,
  lift,
  setBlockType,
  toggleMark,
  wrapIn,
} from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { Slice } from 'prosemirror-model';
import {
  type Command,
  EditorState,
  Plugin,
  type SelectionBookmark,
  TextSelection,
} from 'prosemirror-state';
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  goToNextCell,
  isInTable,
  TableMap,
  tableEditing,
} from 'prosemirror-tables';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { parseDocument, schema, serializeDocument } from './model';

export { parseDocument, schema, serializeDocument } from './model';

function tableContext(state: EditorState) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type === schema.nodes.table) {
      const table = $from.node(depth),
        start = $from.start(depth),
        cell = $from.before(depth + 2) - start,
        map = TableMap.get(table);
      return {
        table,
        start,
        map,
        cell,
        column: map.findCell(cell).left,
        depth,
      };
    }
  return null;
}
export function alignColumn(align: string): Command {
  return (state, dispatch) => {
    const context = tableContext(state);
    if (!context) return false;
    const { map, table, start, column } = context;
    const tr = state.tr;
    for (let row = 0; row < map.height; row++) {
      const pos = map.map[row * map.width + column],
        cell = table.nodeAt(pos)!;
      tr.setNodeMarkup(start + pos, undefined, { ...cell.attrs, align });
    }
    dispatch?.(tr);
    return true;
  };
}
export const nextTableRow: Command = (state, dispatch) => {
  const context = tableContext(state);
  if (!context) return false;
  const next = context.map.nextCell(context.cell, 'vert', 1);
  if (next !== null)
    dispatch?.(
      state.tr.setSelection(
        TextSelection.near(state.doc.resolve(context.start + next + 1)),
      ),
    );
  else
    addRowAfter(state, (tr) => {
      const table = tr.doc.nodeAt(context.start - 1)!;
      const map = TableMap.get(table);
      const pos = map.map[(map.height - 1) * map.width + context.column];
      dispatch?.(
        tr.setSelection(
          TextSelection.near(tr.doc.resolve(context.start + pos + 1)),
        ),
      );
    });
  return true;
};
export function createEditor(host: EditorHost): EditorInstance {
  let loading = false,
    destroyed = false,
    epoch = 0;
  let view!: EditorView;
  const pending = new Set<{ epoch: number; bookmark: SelectionBookmark }>();
  const title = document.createElement('h1');
  title.className = 'title';
  title.contentEditable = 'true';
  title.dataset.ph = '标题';
  title.setAttribute('role', 'textbox');
  title.setAttribute('aria-label', '文章标题');
  host.container.append(title);
  title.oninput = () => host.setMeta('title', title.textContent || '');
  title.onblur = () => host.titleCommitted(title.textContent || '');
  title.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      host.titleCommitted(title.textContent || '');
      view.dispatch(
        view.state.tr.setSelection(TextSelection.atStart(view.state.doc)),
      );
      view.focus();
    }
  };
  const tools = document.createElement('div');
  tools.className = 'table-tools';
  tools.hidden = true;
  host.container.append(tools);
  for (const [label, command] of [
    ['上方插入行', addRowBefore],
    ['下方插入行', addRowAfter],
    ['左侧插入列', addColumnBefore],
    ['右侧插入列', addColumnAfter],
    ['删除行', deleteRow],
    ['删除列', deleteColumn],
    ['左对齐', alignColumn('left')],
    ['居中', alignColumn('center')],
    ['右对齐', alignColumn('right')],
  ] as const) {
    const button = document.createElement('button');
    button.textContent = {
      上方插入行: '↑行',
      下方插入行: '↓行',
      左侧插入列: '←列',
      右侧插入列: '→列',
      删除行: '−行',
      删除列: '−列',
      左对齐: '左',
      居中: '中',
      右对齐: '右',
    }[label];
    button.setAttribute('aria-label', label);
    button.title = label;
    button.onclick = () => {
      command(view.state, view.dispatch, view);
      view.focus();
    };
    button.onmousedown = (e) => {
      e.preventDefault();
    };
    tools.append(button);
  }
  const wrapList = (ordered: boolean): Command =>
    wrapIn(ordered ? schema.nodes.ordered_list : schema.nodes.bullet_list);
  const taskList: Command = (state, dispatch) => {
    if (
      state.selection.$from.depth >= 2 &&
      state.selection.$from.node(-1).type === schema.nodes.list_item
    ) {
      const pos = state.selection.$from.before(state.selection.$from.depth - 1),
        node = state.doc.nodeAt(pos)!;
      dispatch?.(
        state.tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          checked: false,
        }),
      );
      return true;
    }
    return wrapList(false)(state, (tr) => {
      const { $from } = tr.selection;
      tr.setNodeMarkup($from.before($from.depth - 1), undefined, {
        checked: false,
      });
      dispatch?.(tr);
    });
  };
  function template(image: boolean) {
    const text = image ? '![说明](地址)' : '[文字](地址)',
      selection = view.state.selection;
    const node = schema.nodes.raw_inline.create(null, schema.text(text));
    const tr = view.state.tr.replaceSelectionWith(node);
    const start = tr.selection.from - node.nodeSize + 1;
    tr.setSelection(
      TextSelection.create(
        tr.doc,
        start + text.indexOf('地址'),
        start + text.indexOf('地址') + 2,
      ),
    );
    view.dispatch(tr.scrollIntoView());
    return true;
  }
  const enter: Command = (state, dispatch) => {
    if (isInTable(state)) return nextTableRow(state, dispatch);
    const { $from, empty } = state.selection,
      parent = $from.parent,
      text = parent.textContent;
    if (
      parent.type === schema.nodes.paragraph &&
      (/^```/.test(text) || text === '---' || /^\|.*\|$/.test(text))
    ) {
      const md =
        text === '---'
          ? '---'
          : text.startsWith('```')
            ? text + '\n\n```'
            : text + '\n' + text.replace(/[^|]/g, '-') + '\n' + text;
      const node = parseDocument(md).firstChild!;
      const tr = state.tr.replaceWith($from.before(), $from.after(), node);
      if (node.isTextblock)
        tr.setSelection(TextSelection.near(tr.doc.resolve($from.before() + 1)));
      dispatch?.(tr);
      return true;
    }
    if (
      empty &&
      $from.depth >= 2 &&
      $from.node(-1).type === schema.nodes.list_item
    ) {
      if (!text) return lift(state, dispatch);
      const attrs = $from.node(-1).attrs;
      dispatch?.(
        state.tr
          .split($from.pos, 2, [
            {
              type: schema.nodes.list_item,
              attrs: {
                ...attrs,
                checked: attrs.checked === null ? null : false,
              },
            },
            { type: schema.nodes.paragraph },
          ])
          .scrollIntoView(),
      );
      return true;
    }
    return false;
  };
  const shortcuts: Record<string, Command> = {
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-b': toggleMark(schema.marks.strong),
    'Mod-i': toggleMark(schema.marks.em),
    'Mod-e': toggleMark(schema.marks.code),
    'Mod-Shift-x': toggleMark(schema.marks.strike),
    'Mod-Shift-q': wrapIn(schema.nodes.blockquote),
    'Mod-Alt-0': setBlockType(schema.nodes.paragraph),
    'Mod-Alt-c': setBlockType(schema.nodes.code_block),
    'Mod-Shift-8': wrapList(false),
    'Mod-Shift-7': wrapList(true),
    'Mod-Shift-9': taskList,
    'Mod-Shift-i': () => template(true),
    'Mod-k': () => template(false),
    'Mod-Shift--': () => {
      insert('---\n');
      return true;
    },
    'Mod-Alt-t': () => {
      insert('| a | b | c |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n');
      return true;
    },
    Tab: goToNextCell(1),
    'Shift-Tab': goToNextCell(-1),
    Enter: enter,
  };
  for (let i = 1; i <= 6; i++)
    shortcuts[`Mod-Alt-${i}`] = setBlockType(schema.nodes.heading, {
      level: i,
    });
  const rules = [
    textblockTypeInputRule(/^(#{1,6})\s$/, schema.nodes.heading, (m) => ({
      level: m[1].length,
    })),
    wrappingInputRule(/^>\s$/, schema.nodes.blockquote),
    wrappingInputRule(/^[-*]\s$/, schema.nodes.bullet_list),
    wrappingInputRule(/^1\.\s$/, schema.nodes.ordered_list),
    new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
      const { $from } = state.selection;
      if ($from.depth < 2 || $from.node(-1).type !== schema.nodes.list_item)
        return null;
      const pos = $from.before($from.depth - 1),
        node = state.doc.nodeAt(pos)!;
      return state.tr.delete(start, end).setNodeMarkup(pos, undefined, {
        ...node.attrs,
        checked: match[1] !== ' ',
      });
    }),
  ];
  for (const [regex, mark] of [
    [/\*\*([^*]+)\*\*$/, schema.marks.strong],
    [/\*([^*]+)\*$/, schema.marks.em],
    [/~~([^~]+)~~$/, schema.marks.strike],
    [/`([^`]+)`$/, schema.marks.code],
  ] as const)
    rules.push(
      new InputRule(regex, (state, match, start, end) => {
        if (
          mark === schema.marks.em &&
          start > 1 &&
          state.doc.textBetween(start - 1, start) === '*'
        )
          return null;
        return state.tr
          .insertText(match[1], start, end)
          .addMark(start, start + match[1].length, mark.create());
      }),
    );
  rules.push(
    new InputRule(/!?\[[^\]]+\]\([^\n]+\)$/, (state, match, start, end) => {
      const inline = parseDocument(match[0]).firstChild?.content;
      return inline ? state.tr.replaceWith(start, end, inline) : null;
    }),
  );
  const markers = new Plugin({
    props: {
      decorations(state) {
        if (!view?.hasFocus() || !state.selection.empty) return null;
        const { $from } = state.selection,
          decorations: Decoration[] = [],
          parent = $from.parent;
        const widget = (pos: number, text: string, side = -1) => {
          const span = document.createElement('span');
          span.className = 'mdmark';
          span.textContent = text;
          span.contentEditable = 'false';
          return Decoration.widget(pos, span, { side });
        };
        if (parent.type === schema.nodes.heading)
          decorations.push(
            widget($from.start(), '#'.repeat(parent.attrs.level) + ' '),
          );
        if (parent.type === schema.nodes.code_block) {
          decorations.push(
            widget($from.start(), '```' + parent.attrs.lang + '\n'),
          );
          decorations.push(widget($from.end(), '\n```', 1));
        }
        let offset = $from.start();
        parent.forEach((node) => {
          const end = offset + node.nodeSize;
          if (node.isText && $from.pos >= offset && $from.pos <= end)
            for (const mark of node.marks) {
              const delimiter = (
                { strong: '**', em: '*', strike: '~~', code: '`' } as Record<
                  string,
                  string
                >
              )[mark.type.name];
              if (delimiter) {
                decorations.push(widget(offset, delimiter));
                decorations.push(widget(end, delimiter, 1));
              }
            }
          offset = end;
        });
        return DecorationSet.create(state.doc, decorations);
      },
    },
    appendTransaction(transactions, _previous, state) {
      if (!transactions.some((tr) => tr.selectionSet)) return null;
      const tr = state.tr;
      let converted = false;
      state.doc.descendants((node, pos) => {
        if (
          node.type !== schema.nodes.raw_inline ||
          (state.selection.from > pos &&
            state.selection.to < pos + node.nodeSize)
        )
          return;
        const parsed = parseDocument(node.textContent).firstChild;
        if (
          !parsed ||
          parsed.type !== schema.nodes.paragraph ||
          !/^!?\[[\s\S]*\]\([\s\S]*\)$/.test(node.textContent)
        )
          return;
        tr.replaceWith(
          tr.mapping.map(pos),
          tr.mapping.map(pos + node.nodeSize),
          parsed.content,
        );
        converted = true;
      });
      return converted ? tr : null;
    },
  });
  const plugins = [
    history(),
    inputRules({ rules }),
    keymap(shortcuts),
    keymap(baseKeymap),
    tableEditing(),
    markers,
  ];
  const makeState = (body: string) =>
    EditorState.create({ schema, doc: parseDocument(body), plugins });
  function positionTools() {
    const context = tableContext(view.state);
    tools.hidden = !context;
    if (!context) return;
    const dom = view.nodeDOM(context.start - 1) as HTMLElement;
    const tableRect = dom.getBoundingClientRect(),
      containerRect = host.container.getBoundingClientRect();
    tools.style.top = `${tableRect.top - containerRect.top - tools.offsetHeight - 5}px`;
  }
  view = new EditorView(host.container, {
    state: makeState(''),
    dispatchTransaction(tr) {
      for (const insertion of pending)
        insertion.bookmark = insertion.bookmark.map(tr.mapping);
      view.updateState(view.state.apply(tr));
      positionTools();
      if (tr.docChanged && !loading) host.markDirty();
    },
    nodeViews: {
      image(node) {
        const image = document.createElement('img');
        image.src = host.resolveImage(node.attrs.src);
        image.alt = node.attrs.alt || node.attrs.src;
        if (node.attrs.title) image.title = node.attrs.title;
        image.onerror = () => {
          image.classList.add('image-failed');
          image.alt = '图片 · ' + node.attrs.src.split('/').pop();
        };
        return { dom: image };
      },
      code_block(node) {
        let current = node;
        const pre = document.createElement('pre'),
          code = document.createElement('code'),
          controls = document.createElement('span'),
          language = document.createElement('span'),
          copy = document.createElement('button');
        pre.className = 'zone';
        controls.className = 'tools intent';
        controls.contentEditable = 'false';
        language.textContent = node.attrs.lang;
        copy.textContent = '复制';
        copy.className = 'btn text sm';
        copy.onmousedown = (e) => {
          e.preventDefault();
        };
        copy.onclick = () => {
          void navigator.clipboard
            .writeText(current.textContent)
            .catch((error) => {
              host.container.dispatchEvent(
                new CustomEvent('editor:error', { detail: error }),
              );
            });
        };
        controls.append(language, copy);
        pre.append(controls, code);
        return {
          dom: pre,
          contentDOM: code,
          update(next) {
            if (next.type !== current.type) return false;
            current = next;
            language.textContent = next.attrs.lang;
            return true;
          },
          ignoreMutation: (m) => controls.contains(m.target),
        };
      },
    },
    handleDOMEvents: {
      paste: (_, e) => {
        const files = Array.from(e.clipboardData?.files || []);
        if (!files.length) return false;
        e.preventDefault();
        void insertFiles(files);
        return true;
      },
      drop: (_, e) => {
        const files = Array.from(e.dataTransfer?.files || []);
        if (!files.length) return false;
        e.preventDefault();
        const pos = view.posAtCoords({ left: e.clientX, top: e.clientY });
        if (pos)
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.near(view.state.doc.resolve(pos.pos)),
            ),
          );
        void insertFiles(files);
        return true;
      },
      focus: () => {
        queueMicrotask(() => {
          if (!destroyed) view.dispatch(view.state.tr);
        });
        return false;
      },
      click: (_, e) => {
        const li = (e.target as HTMLElement).closest('li[data-checked]');
        if (!li || e.clientX > li.getBoundingClientRect().left + 10)
          return false;
        const pos = view.posAtDOM(li, 0) - 1,
          node = view.state.doc.nodeAt(pos);
        if (node)
          view.dispatch(
            view.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              checked: !node.attrs.checked,
            }),
          );
        return false;
      },
    },
  });
  async function insertFiles(files: File[]) {
    const insertion = { epoch, bookmark: view.state.selection.getBookmark() };
    pending.add(insertion);
    try {
      const md = await host.drop(files);
      if (md && !destroyed && insertion.epoch === epoch) {
        const selection = insertion.bookmark.resolve(view.state.doc);
        const tr = view.state.tr.setSelection(selection);
        insert(md, tr);
      }
    } catch (error) {
      host.container.dispatchEvent(
        new CustomEvent('editor:error', { detail: error }),
      );
    } finally {
      pending.delete(insertion);
    }
  }
  function insert(md: string, tr = view.state.tr) {
    const parsed = parseDocument(md);
    const inline =
      parsed.childCount === 1 &&
      parsed.firstChild?.type === schema.nodes.paragraph;
    const slice = inline
      ? new Slice(parsed.firstChild!.content, 0, 0)
      : new Slice(parsed.content, 0, 0);
    view.dispatch(tr.replaceSelection(slice).scrollIntoView());
  }
  return {
    load(doc, state) {
      epoch++;
      pending.clear();
      loading = true;
      try {
        title.textContent = String(doc.meta.title || '');
        view.updateState(
          state instanceof EditorState ? state : makeState(doc.body),
        );
        positionTools();
      } finally {
        loading = false;
      }
    },
    getBody: () => serializeDocument(view.state.doc),
    updateMeta(meta) {
      if (document.activeElement !== title)
        title.textContent = String(meta.title || '');
    },
    insertMarkdown: insert,
    saveState: () => view.state,
    getCursor: () => ({
      anchor: view.state.selection.anchor,
      head: view.state.selection.head,
    }),
    setCursor(cursor) {
      const value = cursor as { anchor?: number; head?: number };
      if (typeof value?.anchor === 'number') {
        const clamp = (n: number) =>
          Math.max(0, Math.min(view.state.doc.content.size, n));
        view.dispatch(
          view.state.tr.setSelection(
            TextSelection.create(
              view.state.doc,
              clamp(value.anchor),
              clamp(value.head ?? value.anchor),
            ),
          ),
        );
      }
    },
    focus() {
      if (!title.textContent && !view.state.doc.textContent) title.focus();
      else view.focus();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      epoch++;
      pending.clear();
      view.destroy();
      title.remove();
      tools.remove();
    },
  };
}
