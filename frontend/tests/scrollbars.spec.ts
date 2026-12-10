import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { MemorySeed, PluginInfo } from '../src/bridge/types';

const pluginRoot = process.env.SAFFRON_PLUGIN_DIR || path.resolve('../plugins');
const folders = ['editor-default', 'theme-light', 'theme-dark'];
const plugins: (PluginInfo & { folder: string })[] = folders
  .filter((name) =>
    existsSync(path.join(pluginRoot, name, 'saffron-plugin.json')),
  )
  .map((name) => ({
    manifest: JSON.parse(
      readFileSync(path.join(pluginRoot, name, 'saffron-plugin.json'), 'utf8'),
    ),
    folder: name,
  }))
  .map((plugin) => ({
    id: plugin.manifest.id,
    manifest: plugin.manifest,
    source: 'builtin' as const,
    version: '0.1.0',
    origin: { kind: 'builtin' as const },
    enabled: true,
    removable: false,
    locked: false,
    folder: plugin.folder,
  }));
const longArticle = `---
title: 长文
---
${Array.from(
  { length: 80 },
  (_, index) =>
    `第 ${index + 1} 段。滚动条应当停留在写作区右缘，并随主题改变颜色。`,
).join('\n\n')}
`;

async function seed(page: Page) {
  const seedData: MemorySeed = {
    os:
      process.platform === 'darwin'
        ? 'darwin'
        : process.platform === 'win32'
          ? 'windows'
          : 'linux',
    library: {
      path: '/writing',
      files: { '长文.md': longArticle },
    },
    settings: {},
    appState: {
      lastArticle: { library: '/writing', path: '长文.md' },
      layout: {
        articleList: { open: true, width: 220 },
        pluginArea: { width: 340 },
        panels: [],
        sidebarOrder: [],
      },
    },
    plugins: plugins.map(({ folder: _folder, ...plugin }) => plugin),
  };
  await page.addInitScript((seed) => {
    window.__SAFFRON_SEED__ = seed;
  }, seedData);
  await page.context().route('**/plugins/**', async (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/plugins/')) return route.continue();
    const relative = decodeURIComponent(url.pathname.replace('/plugins/', ''));
    let file: string;
    if (relative.startsWith('_shared/')) file = path.join(pluginRoot, relative);
    else {
      const [id, ...parts] = relative.split('/');
      const folder = plugins.find((plugin) => plugin.id === id)?.folder;
      file = path.join(pluginRoot, folder || '', ...parts);
    }
    if (!existsSync(file)) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    await route.fulfill({
      body: readFileSync(file),
      contentType: file.endsWith('.js')
        ? 'text/javascript'
        : file.endsWith('.css')
          ? 'text/css'
          : file.endsWith('.woff2')
            ? 'font/woff2'
            : 'application/octet-stream',
    });
  });
}
async function evalApp(page: Page, body: string) {
  return page.evaluate(
    `(async()=>{const {backend}=await import('/src/bridge/index.ts');${body}})()`,
  );
}
async function expectThemedScrollbar(scroller: Locator) {
  await expect
    .poll(() =>
      scroller.evaluate(
        (element) => element.scrollHeight - element.clientHeight,
      ),
    )
    .toBeGreaterThan(100);
  expect(
    await scroller.evaluate((element) =>
      element instanceof HTMLElement
        ? element.offsetWidth - element.clientWidth
        : 0,
    ),
  ).toBe(10);
}
async function captureScroller(
  scroller: Locator,
  name: string,
  theme: 'light' | 'dark',
) {
  await scroller.evaluate(() => document.fonts.ready);
  await expect(scroller).toHaveScreenshot(`${name}-${theme}.png`, {
    maxDiffPixelRatio: 0.001,
    animations: 'disabled',
  });
}
async function sampleScrollbarThemeTransition(page: Page, theme: string) {
  return page.evaluate(async (nextTheme) => {
    const bridgeSpecifier = '/src/bridge/index.ts';
    const { backend } = (await import(
      bridgeSpecifier
    )) as typeof import('../src/bridge/index');
    const element = document.querySelector('.writing');
    const values: string[] = [];
    let previous = '';
    const started = performance.now();
    const completion = new Promise<string[]>((resolve) => {
      const sample = () => {
        const value = element
          ? getComputedStyle(element)
              .getPropertyValue('--scrollbar-thumb-color')
              .trim()
          : '';
        if (value && value !== previous) {
          values.push(value);
          previous = value;
        }
        if (performance.now() - started < 420) requestAnimationFrame(sample);
        else resolve(values);
      };
      sample();
    });
    await backend.settings.set('core', 'theme', nextTheme);
    return completion;
  }, theme);
}

test('article and settings scrollbars follow the active theme', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 620 });
  await seed(page);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '长文',
  );
  await evalApp(
    page,
    "await backend.settings.set('core','theme','saffron.theme-light/light')",
  );
  await expect(page.locator('#theme')).toHaveAttribute('href', /theme-light/);

  const writing = page.locator('.writing');
  await expectThemedScrollbar(writing);
  await captureScroller(writing, 'writing-scrollbar', 'light');

  const transitionSamples = await sampleScrollbarThemeTransition(
    page,
    'saffron.theme-dark/dark',
  );
  expect(transitionSamples[0]).toBe('rgb(162, 166, 173)');
  expect(transitionSamples.at(-1)).toBe('rgb(94, 97, 104)');
  expect(transitionSamples.length).toBeGreaterThan(2);
  await expect(page.locator('#theme')).toHaveAttribute('href', /theme-dark/);
  await captureScroller(writing, 'writing-scrollbar', 'dark');

  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toBeVisible();
  const settings = page.locator('.spage');
  await expectThemedScrollbar(settings);
  await captureScroller(settings, 'settings-scrollbar', 'dark');

  await evalApp(
    page,
    "await backend.settings.set('core','theme','saffron.theme-light/light')",
  );
  await expect(page.locator('#theme')).toHaveAttribute('href', /theme-light/);
  await captureScroller(settings, 'settings-scrollbar', 'light');
});
