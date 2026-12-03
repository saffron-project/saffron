import type { DialogResult, DialogSpec, ViewNode } from '@saffron/plugin-api';

interface Handle {
  update(view: ViewNode): void;
  close(result: DialogResult): void;
}
interface Item {
  spec: DialogSpec;
  windowId: string;
  resolve: (result: DialogResult) => void;
  handle?: Handle;
  stop?: () => void;
  settled: boolean;
}
/** Only the front of a plugin's queue owns a remote result subscription. */
export class PluginDialogs {
  private queue: Item[] = [];
  constructor(
    private local: (
      spec: DialogSpec,
      done: (r: DialogResult) => void,
    ) => Handle,
    private remote: (
      windowId: string,
      spec: DialogSpec,
      done: (r: DialogResult) => void,
    ) => {
      update(view: ViewNode): void;
      close(result: DialogResult): void;
      stop(): void;
    },
  ) {}
  show(spec: DialogSpec, windowId = 'main'): Promise<DialogResult> {
    return new Promise((resolve) => {
      this.queue.push({ spec, windowId, resolve, settled: false });
      if (this.queue.length === 1) this.open();
    });
  }
  private open() {
    const item = this.queue[0];
    if (!item) return;
    const done = (result: DialogResult) => this.finish(item, result);
    if (item.windowId === 'main') item.handle = this.local(item.spec, done);
    else {
      const handle = this.remote(item.windowId, item.spec, done);
      item.handle = handle;
      item.stop = () => handle.stop();
    }
  }
  private finish(item: Item, result: DialogResult) {
    if (item.settled) return;
    item.settled = true;
    item.stop?.();
    const first = this.queue[0] === item;
    this.queue = this.queue.filter((i) => i !== item);
    item.resolve(result);
    if (first)
      queueMicrotask(() => {
        if (!this.queue[0]?.handle) this.open();
      });
  }
  update(view: ViewNode) {
    const item = this.queue[0];
    if (!item) return;
    item.spec = { ...item.spec, view };
    item.handle?.update(view);
  }
  close(result: DialogResult) {
    const item = this.queue[0];
    if (!item) return;
    item.stop?.();
    item.handle?.close(result);
    this.finish(item, result);
  }
  cancelWindow(windowId: string) {
    for (const item of [...this.queue])
      if (item.windowId === windowId) {
        item.stop?.();
        item.handle?.close({ button: null, values: {} });
        this.finish(item, { button: null, values: {} });
      }
  }
  dispose() {
    const items = this.queue;
    this.queue = [];
    for (const item of items) {
      item.stop?.();
      item.handle?.close({ button: null, values: {} });
      item.settled = true;
      item.resolve({ button: null, values: {} });
    }
  }
}
