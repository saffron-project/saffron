import type { EditorHost, EditorInstance } from '@saffron/plugin-api';
export function createEditor(host: EditorHost): EditorInstance {
  const input = document.createElement('textarea');
  host.container.append(input);
  input.addEventListener('input', () => host.markDirty());
  return {
    load(doc) {
      input.value = doc.body;
    },
    getBody: () => input.value,
    updateMeta() {},
    insertMarkdown(md) {
      input.setRangeText(md, input.selectionStart, input.selectionEnd, 'end');
    },
    saveState: () => ({ start: input.selectionStart, end: input.selectionEnd }),
    getCursor: () => input.selectionStart,
    setCursor(cursor) {
      input.setSelectionRange(Number(cursor), Number(cursor));
    },
    focus() {
      input.focus();
    },
    destroy() {
      input.remove();
    },
  };
}
