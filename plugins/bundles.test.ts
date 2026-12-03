import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { expect, it } from 'vitest';

for (const name of [
  'image',
  'word-count',
  'quick-publish',
  'wordpress',
  'copy-rich-text',
]) {
  it(`activates the actual ${name} bundle without a DOM`, async () => {
    const worker = new Worker(
      `
      const {parentPort,workerData}=require('node:worker_threads');
      globalThis.self={postMessage:(m,t)=>parentPort.postMessage(m,t),addEventListener:(name,fn)=>{if(name==='message')parentPort.on('message',data=>fn({data}));}};
      import(workerData).catch(e=>{throw e;});
    `,
      {
        eval: true,
        workerData: pathToFileURL(resolve('plugins', name, 'dist/main.js'))
          .href,
      },
    );
    try {
      await new Promise<void>((done, reject) => {
        const timer = setTimeout(
          () => reject(Error('Worker activation timed out')),
          5000,
        );
        worker.on('error', reject);
        worker.on('message', (m) => {
          if (m.type === 'ready')
            worker.postMessage({
              type: 'req',
              id: 'activation',
              method: 'activate',
              args: [{ manifest: { id: `saffron.${name}` }, settings: {} }],
            });
          if (m.type === 'req') {
            let value: unknown = null;
            if (
              m.method === 'publish.list' ||
              m.method === 'publishHistory.list'
            )
              value = [];
            if (
              m.method.includes('register') ||
              m.method.includes('onDid') ||
              m.method === 'ui.onAction'
            )
              value = 'reg:' + m.id;
            worker.postMessage({ type: 'res', id: m.id, ok: true, value });
          }
          if (m.type === 'error') {
            clearTimeout(timer);
            reject(Error(m.error.message));
          }
          if (m.type === 'res' && m.id === 'activation') {
            clearTimeout(timer);
            m.ok ? done() : reject(Error(m.error.message));
          }
        });
      });
      expect(true).toBe(true);
    } finally {
      await worker.terminate();
    }
  });
}
