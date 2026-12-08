import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data) {
  let c = 0xffffffff;
  for (const byte of data) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zipStore(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [nameText, data] of files) {
    const name = Buffer.from(nameText);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(0, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt16LE(0, 30);
    entry.writeUInt16LE(0, 32);
    entry.writeUInt16LE(0, 34);
    entry.writeUInt16LE(0, 36);
    entry.writeUInt32LE(0, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([entry, name]));
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, directory, end]);
}
async function freePort() {
  const listener = createTcpServer();
  await new Promise((done) => listener.listen(0, '127.0.0.1', done));
  const port = listener.address().port;
  await new Promise((done) => listener.close(done));
  return port;
}
function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

const root = await mkdtemp(join(tmpdir(), 'saffron-market-e2e-'));
const library = join(root, 'library');
await mkdir(library);
await writeFile(
  join(library, 'hello.md'),
  '---\ntitle: 市场验收\n---\nHello market.\n',
);
const fixture = await readFile(
  'testdata/plugins/cap-status/dist/main.js',
  'utf8',
);
function packageVersion(version, statusText) {
  const main = fixture
    .replaceAll('test.cap-status.run', 'test.market-status.run')
    .replace('测试状态', statusText);
  const manifest = JSON.stringify({
    id: 'test.market-status',
    name: '市场状态插件',
    version,
    apiVersion: 1,
    type: 'feature',
    main: 'dist/main.js',
    author: 'saffron-project',
    description: '端到端验收插件',
    repository:
      'https://github.com/saffron-project/saffron-plugin-market-status',
    contributes: {
      commands: [{ id: 'test.market-status.run', title: '市场状态命令' }],
      statusItems: [{ id: 'status', align: 'right' }],
    },
  });
  return zipStore([
    ['saffron-plugin.json', Buffer.from(manifest)],
    ['dist/main.js', Buffer.from(main)],
  ]);
}
const packages = {
  '1.0.0': packageVersion('1.0.0', '市场状态 1.0.0'),
  '1.1.0': packageVersion('1.1.0', '市场状态 1.1.0'),
};
let indexedVersion = '1.0.0';
const marketPort = await freePort();
const marketServer = createHttpServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (url.pathname === '/index.json') {
    const pkg = packages[indexedVersion];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        schema: 1,
        generatedAt: '2026-01-01T00:00:00Z',
        plugins: [
          {
            id: 'test.market-status',
            name: '市场状态插件',
            author: 'saffron-project',
            description: '端到端验收插件',
            type: 'feature',
            repository:
              'https://github.com/saffron-project/saffron-plugin-market-status',
            official: true,
            versions: [
              {
                version: indexedVersion,
                apiVersion: 1,
                minAppVersion: '0.0.0',
                url: `http://127.0.0.1:${marketPort}/plugin-${indexedVersion}.zip`,
                sha256: sha256(pkg),
                size: pkg.length,
                publishedAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
        ],
      }),
    );
    return;
  }
  const match = url.pathname.match(/^\/plugin-(1\.0\.0|1\.1\.0)\.zip$/);
  if (match) {
    res.writeHead(200, { 'content-type': 'application/zip' });
    res.end(packages[match[1]]);
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise((done) => marketServer.listen(marketPort, '127.0.0.1', done));

const appPort = await freePort();
const exe = process.platform === 'win32' ? '.exe' : '';
const server = spawn(resolve(`build/bin/saffron-server${exe}`), [], {
  env: {
    ...process.env,
    SAFFRON_CONFIG_DIR: join(root, 'config'),
    SAFFRON_MARKET_INDEX: `http://127.0.0.1:${marketPort}/index.json`,
    WAILS_SERVER_HOST: '127.0.0.1',
    WAILS_SERVER_PORT: String(appPort),
  },
  stdio: 'ignore',
});
let browser;
try {
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`http://127.0.0.1:${appPort}/`)).status;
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
  await page.goto(`http://127.0.0.1:${appPort}`);
  await page.evaluate(async (library) => {
    const { Call } = await import('/wails/runtime.js');
    const call = (service, method, ...args) =>
      Call.ByName(`saffron/internal/${service}.Binding.${method}`, ...args);
    const info = await call('workspace', 'Open', library);
    await call('appstate', 'Set', 'library', { path: info.path });
  }, library);
  await page.reload();
  await expect(
    page.getByRole('button', { name: '设置', exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('.snav').getByRole('button', { name: '插件市场' }).click();
  const marketRow = page.locator('.mrow').filter({ hasText: '市场状态插件' });
  await expect(marketRow).toContainText('端到端验收插件');
  await marketRow.getByRole('button', { name: '安装', exact: true }).click();
  await expect(marketRow).toContainText('已安装');
  await expect(page.locator('.statusbar')).toContainText('市场状态 1.0.0', {
    timeout: 15000,
  });

  await page
    .locator('.snav')
    .getByRole('button', { name: /已安装插件/ })
    .click();
  const installedRow = page
    .locator('.plugin-row')
    .filter({ hasText: '市场状态插件' });
  await expect(installedRow).toContainText('官方 · 1.0.0');
  await expect(installedRow.getByRole('switch')).toBeChecked();

  indexedVersion = '1.1.0';
  await page.getByRole('button', { name: '检查更新', exact: true }).click();
  await expect(
    installedRow.getByRole('button', { name: '更新到 1.1.0' }),
  ).toBeVisible();
  await installedRow.getByRole('button', { name: '更新到 1.1.0' }).click();
  await expect(installedRow).toContainText('官方 · 1.1.0');
  await expect(page.locator('.statusbar')).toContainText('市场状态 1.1.0', {
    timeout: 15000,
  });
  await expect(page.locator('.statusbar')).not.toContainText('市场状态 1.0.0');
  expect(errors).toEqual([]);
  console.log(
    'Wails server market: install enables immediately and update reloads worker.',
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
  marketServer.close();
  await rm(root, { recursive: true, force: true });
}
