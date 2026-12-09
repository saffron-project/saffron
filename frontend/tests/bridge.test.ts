import { describe, expect, it } from 'vitest';
import { base64, bytes, normalizeError } from '../src/bridge/errors';
import { createMemoryBackend } from '../src/bridge/memory';
import { createWailsBackend } from '../src/bridge/wails';

describe('backend contract', () => {
  it('rejects stale revisions and preserves the disk version until mine is explicit', async () => {
    const b = createMemoryBackend({
      library: { path: '/writing', files: { 'a.md': 'original' } },
    });
    const d = await b.document.open('a.md');
    b.control.writeExternal('a.md', 'external');
    await expect(
      b.document.save({ ...d, baseHash: d.hash, meta: [], body: 'mine' }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await b.document.read('a.md')).body).toBe('external');
    await b.document.save({
      ...d,
      baseHash: d.hash,
      meta: [],
      body: 'mine',
      resolve: 'mine',
      fullMeta: { title: 'hello' },
    });
    expect((await b.document.read('a.md')).meta.title).toBe('hello');
  });
  it('uses core-style unique names for new articles and folders', async () => {
    const b = createMemoryBackend({ library: { path: '/writing', files: {} } });
    expect(await b.workspace.createArticle('')).toBe('未命名.md');
    expect(await b.workspace.createArticle('')).toBe('未命名 2.md');
    expect(await b.workspace.createDir('', '')).toBe('未命名');
    expect(await b.workspace.createDir('', '  ')).toBe('未命名 2');
  });
  it('migrates identity on rename and rejects a replaced path', async () => {
    const b = createMemoryBackend({
      library: { path: '/writing', files: { 'a.md': 'a', 'b.md': 'b' } },
    });
    const d = await b.document.open('a.md');
    await expect(b.workspace.rename('a.md', 'b', false)).rejects.toMatchObject({
      code: 'already_exists',
    });
    const to = await b.workspace.rename('a.md', 'b', true);
    expect(to).toBe('b 2.md');
    expect((await b.document.open(to)).writeToken).toBe(d.writeToken);
    await b.workspace.trash(to);
    await expect(
      b.document.save({ ...d, path: to, baseHash: d.hash, meta: [] }),
    ).rejects.toBeDefined();
  });
  it('sanitizes Wails errors, handles non JSON and round trips binary', () => {
    expect(
      normalizeError({
        cause: {
          code: 'io',
          message: 'disk',
          params: { path: 'a', bad: { x: 1 } },
        },
      }),
    ).toMatchObject({ code: 'io', params: { path: 'a' } });
    expect(normalizeError(Error('oops')).code).toBe('internal');
    const data = new Uint8Array([0, 255, 8, 9]);
    expect(bytes(base64(data))).toEqual(data);
  });
  it('records main window actions in the memory backend', async () => {
    const b = createMemoryBackend();
    await b.app.minimiseMainWindow();
    await b.app.toggleMaximiseMainWindow();
    await b.app.closeMainWindow();
    expect(b.control.windowActions()).toEqual([
      'minimise',
      'toggle-maximise',
      'close',
    ]);
  });
  it('simulates the updater lifecycle in the memory backend', async () => {
    const b = createMemoryBackend({
      update: { available: { version: '1.3.0', notes: '测试更新' } },
    });
    expect((await b.app.updateStatus()).state).toBe('idle');
    const available = await b.app.checkUpdate();
    expect(available).toMatchObject({ state: 'available', version: '1.3.0' });
    const ready = await b.app.downloadUpdate();
    expect(ready.state).toBe('ready');
    await b.app.restartUpdate();
    expect(b.control.updateActions()).toEqual(['check', 'download', 'restart']);
  });
  it('keeps Linux package installations on the manual release path', async () => {
    const b = createMemoryBackend({
      update: {
        status: {
          supported: false,
          reason: 'linux-package',
          state: 'unsupported',
        },
      },
    });
    const status = await b.app.checkUpdate();
    expect(status.supported).toBe(false);
    expect(status.reason).toBe('linux-package');
    await expect(b.app.downloadUpdate()).rejects.toBeDefined();
  });
  it('uses Binding names and converts bytes, secrets and manifests', async () => {
    const calls: unknown[] = [];
    const b = createWailsBackend({
      runtime: {
        Call: {
          ByName: async (n, ...args) => {
            calls.push([n, ...args]);
            if (n.endsWith('ReadFile')) return 'AP8=';
            if (n.endsWith('SecretGet')) return { found: false, value: '' };
            if (n.endsWith('.List')) return [{ id: 'a', manifest: 'bad' }];
            return null;
          },
        },
        Events: { On: () => () => {}, Emit: () => {} },
      },
    });
    expect(await b.workspace.readFile('a')).toEqual(new Uint8Array([0, 255]));
    expect(await b.platform.secretGet('p', 'k')).toBeNull();
    expect((await b.plugin.list())[0].manifest).toBeNull();
    expect(calls[0]).toEqual([
      'saffron/internal/workspace.Binding.ReadFile',
      'a',
    ]);
    await b.app.minimiseMainWindow();
    await b.app.toggleMaximiseMainWindow();
    await b.app.closeMainWindow();
    await b.app.updateStatus();
    await b.app.checkUpdate();
    await b.app.downloadUpdate();
    await b.app.restartUpdate();
    expect(calls.slice(-7)).toEqual([
      ['saffron/internal/app.AppBinding.MinimiseMainWindow'],
      ['saffron/internal/app.AppBinding.ToggleMaximiseMainWindow'],
      ['saffron/internal/app.AppBinding.CloseMainWindow'],
      ['saffron/internal/app.AppBinding.UpdateStatus'],
      ['saffron/internal/app.AppBinding.CheckUpdate'],
      ['saffron/internal/app.AppBinding.DownloadUpdate'],
      ['saffron/internal/app.AppBinding.RestartUpdate'],
    ]);
  });
});
