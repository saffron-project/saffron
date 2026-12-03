import {
  type Manifest,
  type PluginContext,
  type PluginDefinition,
  SaffronError,
} from './types.js';

export interface RpcPort {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener?(type: string, listener: (event: any) => void): void;
}
export function serializeError(error: unknown) {
  const e = error as SaffronError;
  return {
    code: e?.code ?? 'internal',
    message: e?.message ?? String(error),
    detail: e?.detail,
    params: e?.params,
    stack: e?.stack,
  };
}
export function deserializeError(e: any): SaffronError {
  return new SaffronError(
    e?.code ?? 'internal',
    e?.message ?? String(e),
    e?.detail,
    e?.params,
  );
}
export function resolve(articlePath: string, ref: string): string | null {
  if (/^(?:[a-z0-9][a-z0-9+.-]*:|\/|#)/i.test(ref)) return null;
  try {
    ref = decodeURIComponent(ref);
  } catch {
    return null;
  }
  if (
    // biome-ignore lint/suspicious/noControlCharactersInRegex: paths must reject control characters.
    /[\\\x00-\x1f\x7f]/.test(ref) ||
    /^(?:[a-z0-9][a-z0-9+.-]*:|\/|#)/i.test(ref)
  )
    return null;
  const parts = articlePath.split('/').slice(0, -1);
  for (const part of ref.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}
export const resolveReference = resolve;

/** Shared bidirectional transport. The host can use the same codec and callback implementation. */
export class RpcPeer {
  private serial = 0;
  private callbacks = new Map<string, Function>();
  private pending = new Map<
    string,
    {
      resolve: Function;
      reject: Function;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  private handlers = new Map<string, Function>();
  private listeners = new Map<string, Set<Function>>();
  private closed = false;
  constructor(readonly port: RpcPort) {
    port.addEventListener('message', this.receive);
  }
  handle(method: string, handler: Function) {
    this.handlers.set(method, handler);
  }
  on(name: string, handler: Function) {
    const set = this.listeners.get(name) ?? new Set();
    set.add(handler);
    this.listeners.set(name, set);
    return {
      dispose: () => {
        set.delete(handler);
      },
    };
  }
  encode(value: any, transfers: Transferable[] = [], refs: string[] = []): any {
    if (typeof value === 'function') {
      const id = `f${++this.serial}`;
      this.callbacks.set(id, value);
      refs.push(id);
      return { $cb: id };
    }
    if (value instanceof Uint8Array) {
      if (!(value.buffer instanceof ArrayBuffer)) value = value.slice();
      if (!transfers.includes(value.buffer)) transfers.push(value.buffer);
      return {
        $bytes: value.buffer,
        byteOffset: value.byteOffset,
        byteLength: value.byteLength,
      };
    }
    if (Array.isArray(value))
      return value.map((v) => this.encode(v, transfers, refs));
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [
          k,
          this.encode(v, transfers, refs),
        ]),
      );
    return value;
  }
  decode(value: any): any {
    if (value?.$cb)
      return (...args: unknown[]) => this.request(`cb.${value.$cb}`, args, 0);
    if (value?.$bytes instanceof ArrayBuffer)
      return new Uint8Array(value.$bytes, value.byteOffset, value.byteLength);
    if (Array.isArray(value)) return value.map((v) => this.decode(v));
    if (value && typeof value === 'object' && !(value instanceof Uint8Array))
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, this.decode(v)]),
      );
    return value;
  }
  send(message: unknown, refs?: string[]) {
    const transfer: Transferable[] = [];
    const encoded = this.encode(message, transfer, refs);
    this.port.postMessage(encoded, transfer);
  }
  event(name: string, data?: unknown) {
    this.send({ type: 'evt', name, data });
  }
  request(
    method: string,
    args: unknown[] = [],
    timeout = 30000,
    refs?: string[],
  ): Promise<any> {
    if (this.closed)
      return Promise.reject(new SaffronError('internal', '插件通信已关闭'));
    const id = `r${++this.serial}`;
    return new Promise((resolve, reject) => {
      const timer = timeout
        ? setTimeout(() => {
            this.pending.delete(id);
            reject(new SaffronError('timeout', '请求超时'));
          }, timeout)
        : undefined;
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ type: 'req', id, method, args }, refs);
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }
  release(ids: string[]) {
    for (const id of ids) this.callbacks.delete(id);
  }
  private receive = async ({ data: raw }: { data: any }) => {
    const m = this.decode(raw);
    if (m.type === 'ping') {
      this.send({ type: 'pong', n: m.n });
      return;
    }
    if (m.type === 'evt') {
      for (const fn of this.listeners.get(m.name) ?? []) {
        try {
          fn(m.data);
        } catch (e) {
          this.send({ type: 'error', error: serializeError(e) });
        }
      }
    }
    if (m.type === 'res') {
      const p = this.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(m.id);
      m.ok ? p.resolve(m.value) : p.reject(deserializeError(m.error));
    }
    if (m.type === 'req') {
      try {
        const fn = m.method.startsWith('cb.')
          ? this.callbacks.get(m.method.slice(3))
          : this.handlers.get(m.method);
        if (!fn) throw new SaffronError('not_found', '回调或方法不存在');
        this.send({
          type: 'res',
          id: m.id,
          ok: true,
          value: await fn(...m.args),
        });
      } catch (e) {
        this.send({
          type: 'res',
          id: m.id,
          ok: false,
          error: serializeError(e),
        });
      }
    }
  };
  close() {
    this.closed = true;
    this.port.removeEventListener?.('message', this.receive);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new SaffronError('internal', '插件通信已关闭'));
    }
    this.pending.clear();
    this.callbacks.clear();
    this.listeners.clear();
  }
}

export function createPluginContext(
  peer: RpcPeer,
  pluginId: string,
  settings: Record<string, unknown> = {},
): PluginContext {
  const report = (e: unknown) =>
    peer.send({ type: 'error', error: serializeError(e) });
  const call = (method: string, args: any[]) => {
    const interactive = /(?:showDialog|pickFiles|addAccount|publish.run)$/.test(
      method,
    );
    const timeout =
      method === 'net.fetch'
        ? Math.min(args[1]?.timeoutMs ?? 30000, 120000) + 5000
        : interactive
          ? 0
          : 30000;
    return peer.request(method, args, timeout);
  };
  const fire = (method: string, args: any[]) => {
    void call(method, args).catch(report);
  };
  const register = (method: string, args: any[]) => {
    const refs: string[] = [];
    const registration = peer.request(method, args, 30000, refs);
    registration.catch(report);
    return {
      dispose() {
        peer.release(refs);
        void registration
          .then((id) => peer.event('cb.dispose', id))
          .catch(report);
      },
    };
  };
  peer.on('settings:changed', (d: any) => {
    settings[d.key] = d.value;
  });
  const namespaces = [
    'commands',
    'settings',
    'storage',
    'secrets',
    'workspace',
    'publishHistory',
    'publish',
    'net',
    'clipboard',
    'shell',
    'ui',
    'editor',
  ];
  const ctx: any = { pluginId };
  for (const ns of namespaces)
    ctx[ns] = new Proxy(
      {},
      {
        get(_target, name: string) {
          const method = `${ns}.${name}`;
          if (method === 'settings.get') return (key: string) => settings[key];
          if (method === 'workspace.resolve') return resolve;
          if (
            name.startsWith('onDid') ||
            name === 'onAction' ||
            name === 'registerTarget' ||
            name === 'registerDropHandler' ||
            method === 'settings.onDidChange'
          )
            return (...args: any[]) => register(method, args);
          if (method === 'commands.register')
            return (...args: any[]) => ({
              ...register(method, args),
              setEnabled: (enabled: boolean) =>
                peer.event('commands.enabled', { id: args[0], enabled }),
            });
          if (
            [
              'ui.setView',
              'ui.setStatus',
              'ui.updateDialog',
              'ui.closeDialog',
              'ui.notify',
              'publish.notifyAccountsChanged',
            ].includes(method)
          )
            return (...args: any[]) => fire(method, args);
          return (...args: any[]) => call(method, args);
        },
      },
    );
  return ctx;
}
export function installWorker(def: PluginDefinition, port: RpcPort): RpcPeer {
  const peer = new RpcPeer(port);
  peer.handle(
    'activate',
    async (input: {
      manifest: Manifest;
      settings?: Record<string, unknown>;
    }) => {
      await def.activate(
        createPluginContext(peer, input.manifest.id, input.settings),
      );
    },
  );
  peer.handle('deactivate', () => def.deactivate?.());
  port.addEventListener('error', (e: any) =>
    peer.send({ type: 'error', error: serializeError(e.error ?? e.message) }),
  );
  port.addEventListener('unhandledrejection', (e: any) =>
    peer.send({ type: 'error', error: serializeError(e.reason) }),
  );
  peer.send({ type: 'ready' });
  return peer;
}
export function definePlugin(def: PluginDefinition): PluginDefinition {
  if (
    typeof self !== 'undefined' &&
    typeof document === 'undefined' &&
    'postMessage' in self
  )
    installWorker(def, self as unknown as RpcPort);
  return def;
}
