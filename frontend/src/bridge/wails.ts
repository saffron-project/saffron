import { base64, bytes, normalizeError } from './errors';
import type { Backend, PluginInfo } from './types';

type Runtime = {
  Call: { ByName(n: string, ...args: unknown[]): Promise<any> };
  Events: {
    On(n: string, c: (e: { data: any }) => void): () => void;
    Emit(n: string, p: unknown): void;
  };
};
export interface WailsOptions {
  runtime?: Runtime | Promise<Runtime>;
  services?: Partial<Record<Exclude<keyof Backend, 'events'>, string>>;
}
export function createWailsBackend(options: WailsOptions = {}): Backend {
  const runtime = () =>
    options.runtime
      ? Promise.resolve(options.runtime)
      : (import('@wailsio/runtime') as unknown as Promise<Runtime>);
  const names = {
    app: 'saffron/internal/app.AppBinding',
    ...Object.fromEntries(
      [
        'workspace',
        'document',
        'history',
        'settings',
        'appstate',
        'plugin',
        'netproxy',
        'market',
        'platform',
      ].map((n) => [n, `saffron/internal/${n}.Binding`]),
    ),
    ...options.services,
  };
  const result: Record<string, unknown> = {};
  for (const service of Object.keys(names))
    result[service] = new Proxy(
      {},
      {
        get:
          (_, method: string) =>
          async (...args: unknown[]) => {
            try {
              const copied = [...args];
              if (service === 'workspace' && method === 'writeAsset')
                copied[2] = base64(copied[2] as Uint8Array);
              const m =
                method === 'os'
                  ? 'OS'
                  : method[0].toUpperCase() + method.slice(1);
              let value = await (await runtime()).Call.ByName(
                `${names[service as keyof typeof names]}.${m}`,
                ...copied,
              );
              if (service === 'platform' && method === 'secretGet')
                return value.found ? value.value : null;
              if (service === 'workspace' && method === 'readFile')
                return bytes(value);
              if (service === 'platform' && method === 'pickFiles')
                return {
                  ...value,
                  files: (value.files || []).map((f: any) => ({
                    ...f,
                    data: bytes(f.data),
                  })),
                  skipped: value.skipped || [],
                };
              if (
                (service === 'plugin' &&
                  ['list', 'installFromDir'].includes(method)) ||
                (service === 'market' &&
                  ['install', 'update', 'installPreview'].includes(method))
              ) {
                const parse = (p: PluginInfo) => {
                  try {
                    return {
                      ...p,
                      manifest:
                        typeof p.manifest === 'string'
                          ? JSON.parse(p.manifest)
                          : p.manifest,
                    };
                  } catch {
                    return { ...p, manifest: null };
                  }
                };
                value = Array.isArray(value) ? value.map(parse) : parse(value);
              }
              return value;
            } catch (e) {
              throw normalizeError(e);
            }
          },
      },
    );
  function on(name: string, cb: (p: any) => void) {
    let stop: (() => void) | undefined,
      disposed = false;
    void runtime().then((r) => {
      if (!disposed) stop = r.Events.On(name, (e) => cb(e.data));
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }
  result.events = {
    on,
    onUi: on,
    emit: (n: string, p: unknown) => {
      void runtime().then((r) => r.Events.Emit(n, p));
    },
  };
  return result as unknown as Backend;
}
