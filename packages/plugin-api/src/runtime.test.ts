import { expect, it } from 'vitest';
import { validateManifest } from './manifest.js';
import {
  deserializeError,
  RpcPeer,
  resolve,
  serializeError,
} from './runtime.js';
import { SaffronError } from './types.js';

function pair() {
  let la: Function = () => {},
    lb: Function = () => {};
  const a = new RpcPeer({
    postMessage: (m, t) => {
      const data = structuredClone(m, { transfer: t as any });
      queueMicrotask(() => lb({ data }));
    },
    addEventListener: (_, fn) => {
      la = fn;
    },
  });
  const b = new RpcPeer({
    postMessage: (m, t) => {
      const data = structuredClone(m, { transfer: t as any });
      queueMicrotask(() => la({ data }));
    },
    addEventListener: (_, fn) => {
      lb = fn;
    },
  });
  return [a, b];
}
it('pairs reverse callbacks, byte slices, errors and release', async () => {
  const [a, b] = pair();
  b.handle('echo', async (fn: Function, bytes: Uint8Array) => ({
    result: await fn(bytes.slice()),
    bytes,
  }));
  const data = new Uint8Array([1, 2, 3, 4]);
  const result = await a.request('echo', [
    (v: Uint8Array) => Array.from(v).join(','),
    data.subarray(1, 3),
  ]);
  expect(result.result).toBe('2,3');
  expect([...result.bytes]).toEqual([2, 3]);
  expect(data.byteLength).toBe(0);
  b.handle('bad', () => {
    throw new SaffronError('conflict', '失败', 'detail', { x: 2 });
  });
  await expect(a.request('bad')).rejects.toMatchObject({
    code: 'conflict',
    detail: 'detail',
    params: { x: 2 },
  });
  let remote: Function;
  b.handle('capture', (fn: Function) => {
    remote = fn;
  });
  const refs: string[] = [];
  await a.request('capture', [() => 42], 30000, refs);
  a.release(refs);
  await expect(remote!()).rejects.toMatchObject({ code: 'not_found' });
  a.close();
  b.close();
});
it('rejects pending calls on close and reconstructs untyped errors', async () => {
  const [a, b] = pair();
  b.handle('wait', () => new Promise(() => {}));
  const p = a.request('wait');
  a.close();
  await expect(p).rejects.toBeInstanceOf(SaffronError);
  expect(deserializeError(serializeError(Error('x'))).code).toBe('internal');
  b.close();
});
it('normalizes library paths without permitting escapes or schemes', () => {
  expect(resolve('a/post.md', '../assets/a%20b.png')).toBe('assets/a b.png');
  for (const ref of [
    '../../x',
    'https://x',
    '%2Fetc/passwd',
    'bad%zz',
    'a%00',
    'a\\b',
    'data:x',
    '#x',
  ])
    expect(resolve('a/p.md', ref)).toBeNull();
});
it('validates contribution ownership and reserved IDs', () => {
  const m = {
    id: 'saffron.test',
    name: 'Test',
    version: '1.0.0',
    apiVersion: 1,
    type: 'feature',
    main: 'dist/main.js',
  };
  expect(validateManifest(m)).toEqual(m);
  for (const contributes of [
    { panels: [{ id: 'dialog' }] },
    { commands: [{ id: 'other.x' }] },
    { publishTargets: [{ id: 'x' }] },
    { settingsPage: { view: 'dialog' } },
  ])
    expect(() => validateManifest({ ...m, contributes })).toThrow();
  expect(() => validateManifest({ ...m, main: '../main.js' })).toThrow();
});
it('validates publish target setup fields and the shared options namespace', () => {
  const target = {
    id: 'copy',
    name: 'Copy',
    mode: 'copy',
    needsAccount: false,
    setup: [
      {
        key: 'url',
        title: '网页 URL',
        type: 'string',
        default: '',
      },
    ],
  };
  const m = {
    id: 'saffron.test',
    name: 'Test',
    version: '1.0.0',
    apiVersion: 1,
    type: 'publish',
    main: 'dist/main.js',
    contributes: { publishTargets: [target] },
  };
  expect(validateManifest(m)).toEqual(m);
  for (const setup of [
    null,
    'url',
    [{ ...target.setup![0], type: 'number' }],
    [{ ...target.setup![0], default: undefined }],
    [{ ...target.setup![0], title: '' }],
    [{ ...target.setup![0], key: 1 }],
    [{ ...target.setup![0], title: 1 }],
    [{ ...target.setup![0], key: '__proto__' }],
    [{ ...target.setup![0], key: 'prototype' }],
    [{ ...target.setup![0], key: 'constructor' }],
    [{ ...target.setup![0], key: '$cb' }],
    [{ ...target.setup![0], placeholder: 1 }],
    [target.setup![0], target.setup![0]],
  ])
    expect(() =>
      validateManifest({
        ...m,
        contributes: { publishTargets: [{ ...target, setup }] },
      }),
    ).toThrow();
  for (const key of ['url', '__proto__', 'prototype', 'constructor', '$cb'])
    expect(() =>
      validateManifest({
        ...m,
        contributes: {
          publishTargets: [
            {
              ...target,
              setup: key === 'url' ? target.setup : [],
              options: [
                {
                  key,
                  default: 'x',
                  choices: [{ value: 'x', label: 'X' }],
                },
              ],
            },
          ],
        },
      }),
    ).toThrow();
});

it('activates a real Worker definition and responds to heartbeats', async () => {
  const { installWorker } = await import('./runtime.js');
  let receive: Function = () => {};
  const output: any[] = [];
  const peer = installWorker(
    {
      activate(ctx) {
        expect(ctx.pluginId).toBe('test.worker');
        expect(ctx.settings.get('flag')).toBe(true);
      },
    },
    {
      postMessage: (m) => {
        output.push(m);
      },
      addEventListener: (type, fn) => {
        if (type === 'message') receive = fn;
      },
    },
  );
  expect(output[0]).toEqual({ type: 'ready' });
  await receive({
    data: {
      type: 'req',
      id: 'activation',
      method: 'activate',
      args: [{ manifest: { id: 'test.worker' }, settings: { flag: true } }],
    },
  });
  expect(output.find((m) => m.id === 'activation')).toMatchObject({
    type: 'res',
    ok: true,
  });
  await receive({ data: { type: 'ping', n: 3 } });
  expect(output.at(-1)).toEqual({ type: 'pong', n: 3 });
  peer.close();
});
it('releasing local callbacks preserves same-named callbacks owned by the other peer', async () => {
  const [a, b] = pair();
  let fromA: Function, fromB: Function;
  a.handle('capture', (fn: Function) => {
    fromB = fn;
  });
  b.handle('capture', (fn: Function) => {
    fromA = fn;
  });
  const refsA: string[] = [],
    refsB: string[] = [];
  await Promise.all([
    a.request('capture', [() => 1], 30000, refsA),
    b.request('capture', [() => 2], 30000, refsB),
  ]);
  expect(refsA).toEqual(refsB);
  a.release(refsA);
  await expect(fromA!()).rejects.toMatchObject({ code: 'not_found' });
  expect(await fromB!()).toBe(2);
  a.close();
  b.close();
});
