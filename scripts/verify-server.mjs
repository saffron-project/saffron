import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const root = await mkdtemp(join(tmpdir(), 'saffron-e2e-'));
const library = join(root, 'library');
await mkdir(library);
await writeFile(
  join(library, 'hello.md'),
  '---\ntitle: 真实后端\n---\nHello saffron.\n',
);
const listener = createServer();
await new Promise((done) => listener.listen(0, '127.0.0.1', done));
const port = listener.address().port;
await new Promise((done) => listener.close(done));
const market = createHttpServer((request, response) => {
  if (new URL(request.url, 'http://127.0.0.1').pathname === '/index.json') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        schema: 1,
        generatedAt: new Date().toISOString(),
        plugins: [],
      }),
    );
    return;
  }
  response.writeHead(404);
  response.end();
});
await new Promise((done) => market.listen(0, '127.0.0.1', done));
const marketPort = market.address().port;
const exe = process.platform === 'win32' ? '.exe' : '';
const server = spawn(resolve(`build/bin/saffron-server${exe}`), [], {
  env: {
    ...process.env,
    SAFFRON_CONFIG_DIR: join(root, 'config'),
    SAFFRON_MARKET_INDEX: `http://127.0.0.1:${marketPort}/index.json`,
    WAILS_SERVER_HOST: '127.0.0.1',
    WAILS_SERVER_PORT: String(port),
  },
  stdio: 'ignore',
});
let browser;
try {
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`http://127.0.0.1:${port}/`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30000 },
    )
    .toBe(200);
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}`);
  await expect(page.getByRole('button', { name: '打开文件夹…' })).toBeVisible();
  await page.evaluate(async (library) => {
    const { Call } = await import('/wails/runtime.js');
    const call = (s, m, ...args) =>
      Call.ByName(`saffron/internal/${s}.Binding.${m}`, ...args);
    const info = await call('workspace', 'Open', library);
    await call('appstate', 'Set', 'library', { path: info.path });
    await call('appstate', 'Set', 'lastArticle', {
      library: info.path,
      path: 'hello.md',
      cursor: null,
    });
  }, library);
  await page.reload();
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '真实后端',
  );
  await page.locator('.ProseMirror').fill('Real autosave from UI.');
  await expect
    .poll(() => readFile(join(library, 'hello.md'), 'utf8'))
    .toContain('Real autosave from UI.');
  await page.locator('.ProseMirror').fill('Local unsaved version.');
  await writeFile(
    join(library, 'hello.md'),
    '---\ntitle: 外部版本\n---\nExternal edit.\n',
  );
  await expect(
    page.getByText('已在 Saffron 外修改', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '使用磁盘版本' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('External edit.');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '外部版本',
  );
  expect(errors).toEqual([]);
  console.log(
    'Wails server: restoration, real autosave and external conflict passed.',
  );
} finally {
  await browser?.close();
  server.kill();
  await new Promise((done) => {
    if (server.exitCode !== null) return done();
    const timer = setTimeout(() => {
      server.kill('SIGKILL');
      done();
    }, 5000);
    server.once('exit', () => {
      clearTimeout(timer);
      done();
    });
  });
  await new Promise((done) => market.close(done));
  await rm(root, { recursive: true, force: true });
}
