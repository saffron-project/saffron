import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const moduleUrl =
  '/@fs' + path.resolve('../plugins/editor-default/src/index.ts');
async function call(page: any, code: string) {
  return page.evaluate(`(()=>{const {editor}=window.fixture;${code}})()`);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__ = {};
  });
  await page.goto('/');
  await page.getByRole('button', { name: '打开文件夹…' }).waitFor();
  await page.evaluate(async (url) => {
    const { createEditor } = await import(url);
    document.getElementById('app')!.innerHTML = '';
    document.getElementById('app')!.style.display = 'none';
    const container = document.createElement('div');
    container.className = 'doc';
    container.style.background = 'var(--surface)';
    container.style.borderRadius = '24px';
    document.body.style.overflow = 'auto';
    document.body.append(container);
    const fixture: any = { errors: [], drop: async () => undefined };
    container.addEventListener('editor:error', (e: any) =>
      fixture.errors.push(e.detail.message),
    );
    fixture.editor = createEditor({
      container,
      markDirty() {},
      setMeta() {},
      titleCommitted() {},
      resolveImage: (v: string) => v,
      drop: (files: File[]) => fixture.drop(files),
    });
    (window as any).fixture = fixture;
    fixture.editor.load({ path: 'a.md', meta: { title: 'Title' }, body: '' });
  }, moduleUrl);
});
test('splits paragraphs, converts links images tasks and list items, and selects template destinations', async ({
  page,
}) => {
  const pm = page.locator('.ProseMirror');
  await pm.click();
  await page.keyboard.type('abc');
  await call(page, 'editor.setCursor({anchor:2,head:2})');
  await page.keyboard.press('Enter');
  expect(await call(page, 'return editor.getBody()')).toBe('a\n\nbc\n');
  for (const [input, selector] of [
    ['[link](https://example.com)', 'a'],
    ['![alt](image.png)', 'img:not(.ProseMirror-separator)'],
    ['- [ ] task', 'li[data-checked=false]'],
  ] as const) {
    await call(
      page,
      "editor.load({path:'a.md',meta:{title:'Title'},body:''});editor.focus()",
    );
    await page.keyboard.type(input);
    await expect(pm.locator(selector)).toBeVisible();
  }
  await page.keyboard.press('Enter');
  await page.keyboard.type('next');
  await expect(pm.locator('li')).toHaveCount(2);
  expect(await call(page, 'return editor.getBody()')).toContain('- [ ] next');
  for (const shortcut of ['Meta+k', 'Meta+Shift+i']) {
    await call(
      page,
      "editor.load({path:'a.md',meta:{title:'Title'},body:''});editor.focus()",
    );
    await page.keyboard.press(shortcut);
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('地址');
    await page.keyboard.type('https://example.com/img.png');
    expect(await call(page, 'return editor.getBody()')).toContain(
      'https://example.com/img.png',
    );
  }
});
test('aligns a complete table column, moves vertically and positions its toolbar', async ({
  page,
}) => {
  await call(
    page,
    "editor.load({path:'a',meta:{title:'Title'},body:'above\\n\\n| a | b |\\n| --- | --- |\\n| c | d |\\n'});editor.focus()",
  );
  const cells = page.locator('.ProseMirror td');
  await cells.nth(0).click();
  await page.getByRole('button', { name: '居中', exact: true }).click();
  expect(await cells.nth(0).getAttribute('style')).toContain('center');
  expect(await cells.nth(2).getAttribute('style')).toContain('center');
  await page.keyboard.press('Enter');
  const selected = await page.evaluate(
    () => getSelection()?.anchorNode?.parentElement?.closest('td')?.textContent,
  );
  expect(selected).toBe('c');
  const toolbar = await page.locator('.table-tools').boundingBox(),
    table = await page.locator('.ProseMirror table').boundingBox();
  expect(toolbar!.y + toolbar!.height).toBeLessThan(table!.y);
});
test('restores a range cursor, moves title Enter to body start and renders code tools', async ({
  page,
}) => {
  await call(
    page,
    "editor.load({path:'a',meta:{title:'Title'},body:'abcdef\\n\\n```ts\\nconst a = 1;\\n```\\n'});editor.setCursor({anchor:2,head:5})",
  );
  expect(await call(page, 'return editor.getCursor()')).toEqual({
    anchor: 2,
    head: 5,
  });
  await page.getByRole('textbox', { name: '文章标题' }).focus();
  await page.keyboard.press('Enter');
  expect((await call(page, 'return editor.getCursor()')).anchor).toBe(1);
  await page.locator('pre').hover();
  await expect(page.locator('pre .tools')).toContainText('ts');
  await expect(page.getByRole('button', { name: '复制' })).toBeVisible();
});
test('binds delayed paste to its original document and mapped insertion position and reports errors', async ({
  page,
}) => {
  await call(
    page,
    "editor.load({path:'a',meta:{title:'Title'},body:'abcdef'});editor.setCursor({anchor:3,head:3});window.fixture.drop=()=>new Promise(resolve=>window.fixture.complete=resolve)",
  );
  const paste = () =>
    page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(['image'], 'photo.png', { type: 'image/png' }),
      );
      document.querySelector('.ProseMirror')!.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  await paste();
  await call(
    page,
    "editor.load({path:'b',meta:{title:'Title'},body:'second'});window.fixture.complete('![old](a/assets/photo.png)')",
  );
  await expect(page.locator('.ProseMirror')).toHaveText('second');
  expect(await call(page, 'return editor.getBody()')).toBe('second');
  await call(
    page,
    "editor.load({path:'a',meta:{title:'Title'},body:'abcdef'});editor.setCursor({anchor:3,head:3})",
  );
  await paste();
  await call(
    page,
    "editor.setCursor({anchor:1,head:1});editor.insertMarkdown('X');window.fixture.complete('IMAGE')",
  );
  await expect(page.locator('.ProseMirror')).toHaveText('XabIMAGEcdef');
  await call(
    page,
    "window.fixture.drop=async()=>{throw Error('paste failed')}",
  );
  await paste();
  await expect
    .poll(() => call(page, 'return window.fixture.errors'))
    .toContain('paste failed');
});
test('100k-character middle and end input p95 stays under 50ms', async ({
  page,
}, info) => {
  await page.evaluate(() => {
    const fixture = (window as any).fixture;
    fixture.editor.load({
      path: 'large',
      meta: { title: 'Title' },
      body: ('写'.repeat(100) + '\n\n').repeat(1000),
    });
    fixture.editor.focus();
    fixture.latencies = [];
    document.addEventListener(
      'keydown',
      () => {
        const start = performance.now();
        requestAnimationFrame(() =>
          fixture.latencies.push(performance.now() - start),
        );
      },
      { capture: true },
    );
  });
  for (const position of ['middle', 'end']) {
    await call(
      page,
      `const at=${position === 'middle' ? 'Math.floor(editor.getBody().length/2)' : 'editor.getBody().length-1'};editor.setCursor({anchor:at,head:at});editor.focus();window.fixture.latencies=[]`,
    );
    for (let i = 0; i < 30; i++) await page.keyboard.type('a');
    await page.waitForTimeout(50);
    const values: number[] = await call(
      page,
      'return window.fixture.latencies',
    );
    values.sort((a, b) => a - b);
    const p95 = values[Math.floor(values.length * 0.95)];
    writeFileSync(
      `/tmp/saffron-input-${info.project.name}-${position}.json`,
      JSON.stringify({ engine: info.project.name, p95, samples: values }),
    );
    await info.attach('input-' + position, {
      body: JSON.stringify({ engine: info.project.name, p95, samples: values }),
      contentType: 'application/json',
    });
    expect(p95).toBeLessThanOrEqual(50);
  }
});
test('B3 code tools, active Markdown markers and table toolbar render together', async ({
  page,
}, info) => {
  const body =
    '## 小节\n\n**bold** and `code`.\n\n```ts\nconst value = 1;\n```\n\n| a | b |\n| --- | --- |\n| c | d |\n';
  await call(
    page,
    `editor.load({path:'visual',meta:{title:'编辑器'},body:${JSON.stringify(body)}});editor.focus();editor.setCursor({anchor:2,head:2})`,
  );
  await expect(page.locator('.mdmark')).toContainText('##');
  await page.locator('td').first().click();
  await page.locator('pre').hover();
  await expect(
    page.getByRole('button', { name: '复制', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.table-tools')).toBeVisible();
  await expect(page.locator('pre .tools')).toHaveCSS('opacity', '1');
  await page.screenshot({
    path: `/tmp/saffron-${info.project.name}-editor.png`,
  });
});
