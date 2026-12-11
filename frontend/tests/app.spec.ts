import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { parse, wordCount } from '@saffron/markdown';

const pluginRoot = process.env.SAFFRON_PLUGIN_DIR || path.resolve('../plugins');
const names = [
  'editor-default',
  'theme-light',
  'theme-dark',
  'word-count',
  'quick-publish',
  'copy-rich-text',
  'image',
];
const plugins = names
  .filter((n) => existsSync(path.join(pluginRoot, n, 'saffron-plugin.json')))
  .map((n) => ({
    id: '',
    manifest: JSON.parse(
      readFileSync(path.join(pluginRoot, n, 'saffron-plugin.json'), 'utf8'),
    ),
    source: 'builtin',
    version: '0.1.0',
    origin: { kind: 'builtin' },
    enabled: true,
    removable: false,
    locked: false,
  }))
  .map((p) => ({ ...p, id: p.manifest.id }));
const article =
  '---\ntitle: 春天的第一篇\n---\n春天来得很轻，像一封没有署名的信。\n\n## 写作的日常\n\n打开窗，让风吹过书页。Writing is a way of seeing.\n\n- 记录一个念头\n- 留下一个问题\n\n> 把注意力交还给文字。\n';
async function seed(page: any, extras: any[] = []) {
  await page.addInitScript(
    (seed: any) => {
      (window as any).__SAFFRON_SEED__ = seed;
    },
    {
      os:
        process.platform === 'darwin'
          ? 'darwin'
          : process.platform === 'win32'
            ? 'windows'
            : 'linux',
      library: {
        path: '/writing',
        files: { '春天.md': article, '第二篇.md': '第二篇正文' },
      },
      appState: {
        lastArticle: { library: '/writing', path: '春天.md' },
        layout: {
          articleList: { open: true, width: 260 },
          pluginArea: { width: 340 },
          panels: [
            { id: 'core.history', open: true, height: 210 },
            { id: 'saffron.quick-publish/cards', open: true, height: 300 },
          ],
          sidebarOrder: [],
        },
      },
      plugins: [...plugins, ...extras],
    },
  );
  await page.context().route('**/plugins/**', async (route: any) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/plugins/')) return route.continue();
    const relative = decodeURIComponent(url.pathname.replace('/plugins/', ''));
    if (relative.startsWith('test.')) {
      if (relative.endsWith('.svg'))
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="currentColor"/></svg>',
        });
      const id = relative.split('/')[0];
      return route.fulfill({
        contentType: 'text/javascript',
        body: workerFixture(id),
      });
    }
    let file: string;
    if (relative.startsWith('_shared/')) file = path.join(pluginRoot, relative);
    else {
      const [id, ...parts] = relative.split('/');
      const p = plugins.find((p) => p.id === id);
      const folder = names.find(
        (n) =>
          existsSync(path.join(pluginRoot, n, 'saffron-plugin.json')) &&
          JSON.parse(
            readFileSync(
              path.join(pluginRoot, n, 'saffron-plugin.json'),
              'utf8',
            ),
          ).id === p?.id,
      );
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
async function evalApp(page: any, body: string) {
  return page.evaluate(
    `(async()=>{const {backend}=await import('/src/bridge/index.ts');const {editorHost}=await import('/src/editor-host/index.ts');${body}})()`,
  );
}
async function waitForUpdateCheckComplete(page: Page) {
  await expect
    .poll(() =>
      evalApp(page, 'return backend.app.updateStatus().then((s)=>s.state)'),
    )
    .toBe('up-to-date');
}
async function writingSurfacePixels(page: Page, transitioning = false) {
  const frame = await page.evaluate((transitioning) => {
    const writing = document.querySelector('.writing')!;
    const bounds = writing.getBoundingClientRect();
    const group = getComputedStyle(
      document.documentElement,
      '::view-transition-group(main-surface)',
    );
    const origin = transitioning
      ? new DOMMatrix(group.transform)
      : { e: bounds.left, f: bounds.top };
    const left = origin.e;
    const width = transitioning ? Number.parseFloat(group.width) : bounds.width;
    return {
      columns: [left + 32, left + width / 2, left + width - 32].map(Math.floor),
      bottom: Math.round(bounds.bottom),
      corner: { x: Math.floor(left + 3), y: Math.floor(origin.f + 3) },
      surface: getComputedStyle(writing).backgroundColor,
      background: getComputedStyle(document.body).backgroundColor,
    };
  }, transitioning);
  const shot = await page.screenshot({ scale: 'css' });
  return page.evaluate(
    async ({ data, frame }) => {
      const img = new Image();
      img.src = data;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(img, 0, 0);
      const parse = (color: string) =>
        color
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number);
      const surface = parse(frame.surface);
      const background = parse(frame.background);
      const distance = (a: number[], b: number[]) =>
        a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0);
      const isSurface = (pixel: number[]) => {
        const fromSurface = distance(pixel, surface);
        return fromSurface <= distance(pixel, background) && fromSurface < 900;
      };
      const bottom = frame.columns.map((x) => {
        const pixels = context.getImageData(x, 0, 1, img.height).data;
        for (let y = Math.min(frame.bottom + 5, img.height - 1); y >= 0; y--) {
          const pixel = Array.from(pixels.subarray(y * 4, y * 4 + 3));
          if (isSurface(pixel)) return y;
        }
        return -1;
      });
      const { x, y } = frame.corner;
      const corner = Array.from(
        context.getImageData(x, y, 1, 1).data.slice(0, 3),
      );
      return { bottom, cornerIsSurface: isSurface(corner) };
    },
    { data: `data:image/png;base64,${shot.toString('base64')}`, frame },
  );
}
type TransitionTestWindow = Window & {
  layoutTransition?: ViewTransition;
};

async function seekLayoutTransition(page: Page, time: number) {
  return page.evaluate(async (time) => {
    const transition = (window as TransitionTestWindow).layoutTransition;
    if (!transition) return false;
    await transition.ready;
    const animations = document
      .getAnimations()
      .filter(
        (animation) =>
          animation instanceof CSSAnimation &&
          animation.animationName.includes('view-transition'),
      );
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = time;
    }
    return animations.length > 0;
  }, time);
}
async function accentPixelsInBox(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
) {
  const shot = await page.screenshot({ clip: box, scale: 'css' });
  return page.evaluate(
    async (data) => {
      const img = new Image();
      img.src = data;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas 2D unavailable');
      context.drawImage(img, 0, 0);
      const pixels = context.getImageData(0, 0, img.width, img.height).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
        if (r > 150 && r > g + 60 && g < 150 && b < 130) count++;
      }
      return count;
    },
    `data:image/png;base64,${shot.toString('base64')}`,
  );
}
const fixtureManifest = (id: string) => ({
  id,
  manifest: {
    id,
    name: id,
    version: '0.1.0',
    apiVersion: 1,
    type: 'feature',
    main: 'main.js',
    contributes: {
      commands: [{ id: id + '.echo', title: 'Echo' }],
      panels: [{ id: 'panel', title: id, icon: 'reicon:puzzle' }],
    },
  },
  source: 'user',
  version: '0.1.0',
  origin: { kind: 'folder' },
  enabled: true,
  removable: true,
  locked: false,
});

function apiPublishManifest() {
  const plugin: any = fixtureManifest('test.publish-api');
  plugin.manifest.name = '测试 API';
  plugin.manifest.type = 'publish';
  plugin.manifest.contributes = {
    settingsPage: { view: 'settings', keywords: ['账号'] },
    publishTargets: [
      {
        id: 'test-api',
        name: '测试 API',
        mode: 'api',
        needsAccount: true,
        options: [
          {
            key: 'status',
            default: 'publish',
            choices: [
              { value: 'draft', label: '草稿' },
              { value: 'publish', label: '公开' },
            ],
          },
        ],
      },
    ],
  };
  return plugin;
}
function workerFixture(id: string) {
  return `
const id=${JSON.stringify(id)};let sequence=0;const pending=new Map();
function request(method,args){const rid='w'+(++sequence);return new Promise((resolve,reject)=>{pending.set(rid,{resolve,reject});postMessage({type:'req',id:rid,method,args})})}
function respond(m,value){postMessage({type:'res',id:m.id,ok:true,value})}
onmessage=async({data:m})=>{
  if(m.type==='ping'){postMessage({type:'pong',n:m.n});return}
  if(m.type==='res'){const p=pending.get(m.id);pending.delete(m.id);m.ok?p?.resolve(m.value):p?.reject(m.error);return}
  if(m.type!=='req')return;
  try{
    if(m.method==='activate'){
      if(id==='test.crash')throw Error('activation failed');
      if(id==='test.publish-api'){
        await request('publish.registerTarget',['test-api',{listAccounts:{$cb:'listAccounts'},addAccount:{$cb:'addAccount'},publish:{$cb:'publish'}}]);
        await request('ui.setView',['settings',{type:'stack',gap:15,children:[{type:'text',text:'测试 API 设置'}]}]);
      }else{
        await request('commands.register',[id+'.echo',{run:{$cb:'echo'}}]);
        await request('ui.setView',['panel',{type:'text',text:'active'}]);
      }
      postMessage({type:'res',id:m.id,ok:true});
      if(id==='test.hang')setTimeout(()=>{while(true){}},50);
      return;
    }
    if(m.method==='deactivate'){
      await new Promise(r=>setTimeout(r,120));
      await request('storage.set',['deactivated',true]);
      respond(m);
      return;
    }
    if(m.method==='cb.echo'){
      await request('storage.set',['echo',true]);
      respond(m);
      return;
    }
    if(m.method==='cb.listAccounts'){
      respond(m,(await request('storage.get',['accounts']))||[]);
      return;
    }
    if(m.method==='cb.addAccount'){
      const account={id:'account',label:'测试账号'};
      await request('storage.set',['accounts',[account]]);
      await request('publish.notifyAccountsChanged',['test-api']);
      respond(m,account);
      return;
    }
    if(m.method==='cb.publish'){
      const req=m.args[0];
      const response=await request('net.fetch',['https://api.example.test/posts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:req.article.title,content:req.article.body,status:req.options.status}),responseType:'json',proxy:{mode:'custom',url:'http://127.0.0.1:7890',noProxy:'localhost'}}]);
      if(response.status<200||response.status>=300)throw Error('测试 API 返回 '+response.status);
      const url=response.body.url||'https://api.example.test/posts/1';
      const record={platform:'test-api',account:req.account.id,url,id:String(response.body.id||1),status:req.options.status==='draft'?'草稿':'公开',at:new Date().toISOString()};
      await request('publishHistory.add',[req.article.path,record]);
      respond(m,{kind:'published',url});
      return;
    }
    respond(m);
  }catch(error){postMessage({type:'res',id:m.id,ok:false,error:{code:'internal',message:error.message}})}
};
postMessage({type:'ready'});`;
}

test.beforeEach(async ({ page }, info) =>
  seed(
    page,
    info.title.startsWith('Worker')
      ? ['test.lifecycle', 'test.hang', 'test.crash'].map(fixtureManifest)
      : [],
  ),
);
test('writing, autosave, conflict and history remain usable with workers', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' New words.');
  await expect
    .poll(() =>
      evalApp(page, "return (await backend.document.read('春天.md')).body"),
    )
    .toContain('New words.');
  await evalApp(
    page,
    "editorHost.insertMarkdown('local unsaved');backend.control.writeExternal('春天.md','external version')",
  );
  await expect(
    page.getByText('已在 Saffron 外修改', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '保留当前版本' }).click();
  await expect(page.getByText('自动保存已暂停')).toHaveCount(0);
  await evalApp(
    page,
    "await backend.history.add('春天.md',{platform:'wordpress',account:'baba.blog',url:'https://baba.blog/spring',status:'public'});",
  );
  await expect(page.locator('.records')).toContainText('baba.blog');
  await page.screenshot({
    path: `/tmp/saffron-${info.project.name}-writing.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
test('custom SVG panel icons load from plugin resources', async ({ page }) => {
  const custom: any = fixtureManifest('test.custom-icon');
  custom.manifest.contributes.panels[0].icon = 'icon.svg';
  await page.addInitScript((plugin) => {
    (window as any).__SAFFRON_SEED__.plugins.push(plugin);
  }, custom);
  await page.goto('/');
  await expect(
    page.locator('.activity img[src="/plugins/test.custom-icon/icon.svg"]'),
  ).toBeVisible();
});
test('Windows caption buttons invoke main window actions', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__.os = 'windows';
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '最小化' })).toBeVisible();
  await page.getByRole('button', { name: '最小化' }).click();
  await page.getByRole('button', { name: '最大化' }).click();
  await page.getByRole('button', { name: '关闭窗口' }).click();
  expect(
    await evalApp(page, "return backend.control.windowActions().join(',')"),
  ).toBe('minimise,toggle-maximise,close');
  const regions = await page.evaluate(() => ({
    caption: getComputedStyle(document.querySelector('.topbar')!)
      .getPropertyValue('--wails-non-client-region')
      .trim(),
    buttons: [...document.querySelectorAll('.window-controls button')].map(
      (button) =>
        getComputedStyle(button)
          .getPropertyValue('--wails-non-client-region')
          .trim(),
    ),
  }));
  expect(regions).toEqual({
    caption: 'caption',
    buttons: ['minimize', 'maximize', 'close'],
  });
  const geometry = await page.evaluate(() =>
    [...document.querySelectorAll('.window-controls svg')].map((svg) => {
      const r = svg.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        viewBox: svg.getAttribute('viewBox'),
      };
    }),
  );
  expect(geometry).toHaveLength(3);
  for (const icon of geometry) {
    expect(icon).toMatchObject({
      width: 10,
      height: 10,
      viewBox: '0 0 10 10',
    });
    expect(Number.isInteger(icon.x)).toBe(true);
    expect(Number.isInteger(icon.y)).toBe(true);
  }
  await page.mouse.move(0, 0);
  await expect(page.locator('.window-controls')).toHaveScreenshot(
    'windows-caption-buttons.png',
  );
});
test('settings navigation preserves the article list layout position', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__.appState.layout.articleList.width = 320;
  });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  await expect(page.locator('.files')).toHaveCSS('width', '320px');
  const writingLeft = await page
    .locator('.writing')
    .evaluate((el) => el.getBoundingClientRect().left);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.snav')).toHaveCSS('width', '320px');
  const settingsLeft = await page
    .locator('.spage')
    .evaluate((el) => el.getBoundingClientRect().left);
  expect(Math.abs(settingsLeft - writingLeft)).toBeLessThanOrEqual(1);
});
test('general settings write the global proxy object', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toBeVisible();
  const networkGroup = page.locator('.sgroup').filter({
    has: page.getByRole('heading', { name: '网络', exact: true }),
  });
  await networkGroup
    .getByRole('button', { name: '自定义', exact: true })
    .click();
  const url = networkGroup.getByRole('textbox', { name: '代理地址' });
  await expect(url).toBeVisible();
  await url.fill('http://127.0.0.1:7890');
  await url.press('Tab');
  const bypass = networkGroup.getByRole('textbox', { name: '绕过代理' });
  await bypass.fill('localhost,.example.com');
  await bypass.press('Tab');
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>s['network.proxy'])",
      ),
    )
    .toEqual({
      mode: 'custom',
      url: 'http://127.0.0.1:7890',
      noProxy: 'localhost,.example.com',
    });
  await page.getByRole('button', { name: '不使用', exact: true }).click();
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>s['network.proxy']?.mode)",
      ),
    )
    .toBe('direct');
});

test('commands, article creation, settings and focus mode', async ({
  page,
}, info) => {
  await page.addInitScript(`
    const original=document.startViewTransition?.bind(document);
    if(original){window.__viewTransitions=0;document.startViewTransition=callback=>{window.__viewTransitions++;return original(callback)}}
  `);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  await page.keyboard.press('ControlOrMeta+Shift+P');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+Shift+P');
  await expect(
    page.getByRole('textbox', { name: '搜索命令或文章' }),
  ).toBeFocused();
  await page.getByRole('textbox', { name: '搜索命令或文章' }).fill('>一键发布');
  await expect(page.locator('.palette-result')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+Shift+P');
  await page.getByRole('textbox', { name: '搜索命令或文章' }).fill('>新建文章');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText('');
  await page.getByRole('textbox', { name: '文章标题' }).fill('新的开始');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => evalApp(page, 'return editorHost.current().path'))
    .toBe('新的开始.md');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toBeVisible();
  await page.evaluate(
    "import('/src/shell/index.ts').then(({registry})=>registry.dialog({title:'测试模态',view:{type:'text',text:'modal'},buttons:[{id:'close',label:'关闭'}],dismissible:false},{},()=>{},()=>{}))",
  );
  const modal = page.getByRole('dialog', { name: '测试模态', exact: true });
  await expect(modal).toBeVisible();
  await page.mouse.click(12, 12);
  await page.keyboard.press('Escape');
  await expect(modal).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toBeVisible();
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(modal).toHaveCount(0);
  if (await page.evaluate(() => !!document.startViewTransition))
    expect(
      await page.evaluate(() => (window as any).__viewTransitions),
    ).toBeGreaterThan(0);
  await page
    .locator('.settings')
    .getByRole('button', { name: '深色', exact: true })
    .click();
  await expect
    .poll(() =>
      evalApp(page, "return backend.settings.getAll('core').then(s=>s.theme)"),
    )
    .toBe('saffron.theme-dark/dark');
  await page.screenshot({
    path: `/tmp/saffron-${info.project.name}-settings.png`,
  });
  await expect(page.getByRole('button', { name: '返回写作' })).toHaveCount(0);
  await page.getByRole('button', { name: '发布历史', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+F');
  await expect(page.locator('.window')).toHaveClass(/focus/);
  await page.screenshot({
    path: `/tmp/saffron-${info.project.name}-focus.png`,
  });
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: '文章列表', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('ControlOrMeta+p');
  await page.getByRole('textbox', { name: '搜索命令或文章' }).fill('第二');
  await page.keyboard.press('Enter');
  await expect(page.locator('.ProseMirror')).toContainText('第二篇正文');
});
test('application update is confirmed, downloaded and restarted from settings', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__.update = {
      available: { version: '1.3.0', notes: '测试更新' },
    };
  });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: '发现新版本 1.3.0' }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: '发现新版本 1.3.0' }).first().click();
  await expect(
    page.getByRole('heading', { name: '通用', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '下载并安装' }).click();
  await expect(
    page.getByRole('button', { name: '重启完成更新' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '重启完成更新' }).click();
  expect(
    await evalApp(page, "return backend.control.updateActions().join(',')"),
  ).toBe('check,download,restart');
});
test('application update channel and custom source are configurable', async ({
  page,
}) => {
  await page.goto('/');
  await waitForUpdateCheckComplete(page);
  await expect
    .poll(() => evalApp(page, 'return backend.control.updateActions().length'))
    .toBe(1);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const updateGroup = page
    .locator('.sgroup')
    .filter({ has: page.getByRole('heading', { name: '更新', exact: true }) });
  await expect(updateGroup.getByRole('button', { name: '稳定版' })).toHaveClass(
    /on/,
  );
  await expect(
    updateGroup.getByRole('button', { name: '默认', exact: true }),
  ).toHaveClass(/on/);

  await updateGroup.getByRole('button', { name: '预发布版' }).click();
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>s['update.source']?.channel)",
      ),
    )
    .toBe('nightly');
  await expect
    .poll(() => evalApp(page, 'return backend.control.updateActions().length'))
    .toBe(2);
  await waitForUpdateCheckComplete(page);

  await updateGroup.getByRole('button', { name: '自定义' }).click();
  const sourceUrl = updateGroup.getByRole('textbox', { name: '更新地址' });
  await expect(sourceUrl).toBeVisible();
  await sourceUrl.fill('https://updates.example.com/{{channel}}/update.json');
  await sourceUrl.press('Tab');
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>JSON.stringify(s['update.source']))",
      ),
    )
    .toBe(
      JSON.stringify({
        channel: 'nightly',
        mode: 'custom',
        url: 'https://updates.example.com/{{channel}}/update.json',
      }),
    );
  await expect
    .poll(() => evalApp(page, 'return backend.control.updateActions().length'))
    .toBe(3);

  await updateGroup.getByRole('button', { name: '默认', exact: true }).click();
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>s['update.source']?.mode)",
      ),
    )
    .toBe('default');
});
test('invalid update source input keeps the edit draft until corrected', async ({
  page,
}) => {
  await page.goto('/');
  await waitForUpdateCheckComplete(page);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const updateGroup = page.locator('.sgroup').filter({
    has: page.getByRole('heading', { name: '更新', exact: true }),
  });
  await updateGroup.getByRole('button', { name: '自定义' }).click();
  const sourceUrl = updateGroup.getByRole('textbox', { name: '更新地址' });
  await sourceUrl.fill('ftp://example.com/update.json');
  await sourceUrl.press('Tab');
  await expect(sourceUrl).toHaveValue('ftp://example.com/update.json');

  await updateGroup.getByRole('button', { name: '预发布版' }).click();
  await expect(
    updateGroup.getByRole('button', { name: '预发布版' }),
  ).toHaveClass(/on/);
  await expect(sourceUrl).toHaveValue('ftp://example.com/update.json');
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>s['update.source'])",
      ),
    )
    .toBeUndefined();

  await sourceUrl.fill('https://updates.example.com/{{channel}}/update.json');
  await sourceUrl.press('Tab');
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>JSON.stringify(s['update.source']))",
      ),
    )
    .toBe(
      JSON.stringify({
        channel: 'nightly',
        mode: 'custom',
        url: 'https://updates.example.com/{{channel}}/update.json',
      }),
    );
  await expect
    .poll(() => evalApp(page, 'return backend.control.updateActions().length'))
    .toBe(2);
});
test('Linux package installations only offer the release page', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__.update = {
      status: {
        supported: false,
        reason: 'linux-package',
        state: 'unsupported',
      },
    };
  });
  await page.goto('/');
  await evalApp(
    page,
    'window.opened=[];backend.platform.openExternal=async url=>{window.opened.push(url)}',
  );
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(page.getByText('当前安装方式不支持应用内更新')).toBeVisible();
  const releaseButton = page.getByRole('button', { name: '打开发布页' });
  await expect(releaseButton).toBeVisible();
  await expect(page.getByRole('button', { name: '下载并安装' })).toHaveCount(0);

  await releaseButton.click();
  await expect
    .poll(() => evalApp(page, 'return window.opened'))
    .toEqual([
      'https://github.com/saffron-project/saffron/releases/tag/stable',
    ]);

  await page
    .locator('.sgroup')
    .filter({ has: page.getByRole('heading', { name: '更新', exact: true }) })
    .getByRole('button', { name: '预发布版' })
    .click();
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.settings.getAll('core').then(s=>s['update.source']?.channel)",
      ),
    )
    .toBe('nightly');
  await releaseButton.click();
  await expect
    .poll(() => evalApp(page, 'return window.opened'))
    .toEqual([
      'https://github.com/saffron-project/saffron/releases/tag/stable',
      'https://github.com/saffron-project/saffron/releases/tag/nightly',
    ]);
});
test('editor undo, shortcuts, table controls and untouched round trip', async ({
  page,
}) => {
  await page.goto('/');
  const body = await evalApp(
    page,
    "return (await backend.document.read('春天.md')).body",
  );
  expect(await evalApp(page, 'return editorHost.getContent().body')).toBe(body);
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A new paragraph');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+Alt+t');
  await expect(page.locator('.ProseMirror table')).toBeVisible();
  await page.locator('.ProseMirror td').first().click();
  await expect(page.getByRole('button', { name: '下方插入行' })).toBeVisible();
  const count = await page.locator('.ProseMirror tr').count();
  await page.getByRole('button', { name: '下方插入行' }).click();
  await expect(page.locator('.ProseMirror tr')).toHaveCount(count + 1);
});
test('empty start shows a real library action', async ({ page }, info) => {
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__ = {};
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '打开文件夹…' })).toBeVisible();
  await page.screenshot({
    path: `/tmp/saffron-${info.project.name}-empty.png`,
  });
});

test('copy publishing cards and dark theme remain usable', async ({
  page,
}, info) => {
  const configuredUrl = 'https://example.com/configured';
  await page.goto('/');
  await evalApp(
    page,
    'window.opened=[];const originalOpenExternal=backend.platform.openExternal;backend.platform.openExternal=async url=>{window.opened.push(url);return originalOpenExternal(url)}',
  );
  await page.getByRole('button', { name: '添加', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'url 发布', exact: true })
    .click();
  const urlInput = page
    .getByRole('dialog')
    .getByRole('textbox', { name: '网页 URL', exact: true });
  await expect(urlInput).toHaveAttribute(
    'placeholder',
    'https://example.com/editor',
  );
  await urlInput.fill(configuredUrl);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '添加', exact: true })
    .click();
  const card = page.locator('.card').filter({ hasText: 'url 发布' });
  await expect(card).toContainText(configuredUrl);
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: '复制', exact: true }).click();
  await expect(card).toContainText('已复制');
  expect(await evalApp(page, 'return window.opened')).toEqual([configuredUrl]);
  await expect(page.getByRole('button', { name: /一键发布/ })).toHaveCount(0);
  await expect(page).toHaveScreenshot('publish-cards-light.png', {
    maxDiffPixelRatio: 0.001,
  });
  await page.screenshot({
    path: `/tmp/saffron-${info.project.name}-cards.png`,
  });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(card).toBeVisible();
  await expect(page).toHaveScreenshot('publish-cards-dark.png', {
    maxDiffPixelRatio: 0.001,
  });
  await page.screenshot({ path: `/tmp/saffron-${info.project.name}-dark.png` });
});
test('copy cards keep their own URLs across a plugin restart', async ({
  page,
}) => {
  await page.goto('/');
  await evalApp(
    page,
    'window.opened=[];const originalOpenExternal=backend.platform.openExternal;backend.platform.openExternal=async url=>{window.opened.push(url);return originalOpenExternal(url)}',
  );
  await evalApp(
    page,
    'window.copied=[];const originalWriteClipboard=backend.platform.writeClipboard;backend.platform.writeClipboard=async value=>{window.copied.push(value);return originalWriteClipboard(value)}',
  );
  const addCard = async (url: string) => {
    await page.getByRole('button', { name: '添加', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'url 发布', exact: true })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: '网页 URL', exact: true })
      .fill(url);
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '添加', exact: true })
      .click();
  };
  const first = 'https://first.example/editor';
  const second = 'https://second.example/editor';
  await addCard(first);
  await addCard(second);
  const cards = page.locator('.card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText(first);
  await expect(cards.nth(1)).toContainText(second);
  await evalApp(
    page,
    "await backend.plugin.setEnabled('saffron.quick-publish',false)",
  );
  await expect(cards).toHaveCount(0);
  await evalApp(
    page,
    "await backend.plugin.setEnabled('saffron.quick-publish',true)",
  );
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText(first);
  await expect(cards.nth(1)).toContainText(second);
  await cards.nth(0).getByRole('button', { name: '复制', exact: true }).click();
  await expect(cards.nth(0)).toContainText('已复制');
  await cards.nth(1).getByRole('button', { name: '复制', exact: true }).click();
  await expect(cards.nth(1)).toContainText('已复制');
  expect(await evalApp(page, 'return window.opened')).toEqual([first, second]);
  const copied = (await evalApp(page, 'return window.copied')) as {
    text: string;
    html?: string;
  }[];
  expect(copied).toHaveLength(2);
  for (const write of copied) {
    expect(write.text).toContain('春天来得很轻');
    expect(write.html).toContain('<p');
  }
});

test('Worker activation, callback commands, bounded deactivation and hang isolation', async ({
  page,
}) => {
  await page.goto('/');
  const pluginState = (id: string) =>
    page.evaluate(
      `import('/src/plugin-host/index.ts').then(m=>m.state(${JSON.stringify(id)}))`,
    );
  await expect.poll(() => pluginState('test.lifecycle')).toBe('active');
  await expect.poll(() => pluginState('test.crash')).toBe('failed');
  await page.evaluate(
    "import('/src/commands/index.ts').then(m=>m.execute('test.lifecycle.echo'))",
  );
  expect(
    await evalApp(
      page,
      "return backend.plugin.storageGet('test.lifecycle','echo')",
    ),
  ).toBe(true);
  await evalApp(
    page,
    "await backend.plugin.setEnabled('test.lifecycle',false)",
  );
  await expect
    .poll(() =>
      evalApp(
        page,
        "return backend.plugin.storageGet('test.lifecycle','deactivated')",
      ),
    )
    .toBe(true);
  await expect.poll(() => pluginState('test.lifecycle')).toBe('disabled');
  await page.locator('.ProseMirror').click();
  await page.keyboard.type('survives worker hang');
  await expect
    .poll(() =>
      evalApp(page, "return backend.document.read('春天.md').then(d=>d.body)"),
    )
    .toContain('survives worker hang');
  await expect
    .poll(() => pluginState('test.hang'), { timeout: 8000 })
    .toBe('failed');
  await expect(
    page.locator('.toast').filter({ hasText: 'test.hang' }),
  ).toBeVisible();
});
test('external view synchronization and bottom return restore the panel', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '在独立窗口中打开' }).click();
  await expect(
    page.getByRole('heading', { name: '便捷发布', exact: true }),
  ).toHaveCount(0);
  const external = await context.newPage();
  await seed(external);
  await external.goto(
    '/?window=plugin&plugin=saffron.quick-publish&view=cards&windowId=saffron.quick-publish/cards',
  );
  await expect(
    external.getByRole('button', { name: '添加', exact: true }),
  ).toBeVisible();
  await external.getByRole('button', { name: '添加', exact: true }).click();
  await expect(external.getByRole('dialog')).toBeVisible();
  await external
    .getByRole('dialog')
    .getByRole('button', { name: 'url 发布', exact: true })
    .click();
  await external
    .getByRole('dialog')
    .getByRole('textbox', { name: '网页 URL', exact: true })
    .fill('https://example.com/external');
  await external
    .getByRole('dialog')
    .getByRole('button', { name: '添加', exact: true })
    .click();
  await expect(external.locator('.card')).toContainText('url 发布');
  await expect(external.locator('.card')).toContainText(
    'https://example.com/external',
  );
  const bottom = await external
    .getByRole('button', { name: '回到插件区', exact: true })
    .boundingBox();
  expect(bottom!.y).toBeGreaterThan(800);
  await external
    .getByRole('button', { name: '回到插件区', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: '便捷发布', exact: true }),
  ).toBeVisible();
  await external.close();
});
test('API publish target publishes the saved article and records history through the host', async ({
  page,
}) => {
  await page.addInitScript((plugin) => {
    (window as any).__SAFFRON_SEED__.plugins.push(plugin);
  }, apiPublishManifest());
  await page.goto('/');
  await evalApp(
    page,
    `await backend.plugin.storageSet('test.publish-api','accounts',[{id:'account',label:'测试账号'}]);window.posts=[];backend.control.setFetchHandler(req=>{if(req.url.includes('posts')){window.posts.push(JSON.parse(req.bodyText));window.proxyRequest=req.proxy;return {status:201,headers:{},body:JSON.stringify({id:101,url:'https://api.example.test/spring'})}}return {status:200,headers:{},body:'[]'}});`,
  );
  await page.getByRole('button', { name: '添加', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '测试 API', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '测试账号', exact: true })
    .click();
  const card = page.locator('.card').filter({ hasText: '测试 API' });
  await expect(card).toBeVisible();
  await evalApp(page, "editorHost.insertMarkdown('fresh edit before publish')");
  await card.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.locator('.records')).toContainText(
    'https://api.example.test/spring',
  );
  expect(await page.evaluate('window.posts[0].content')).toContain(
    'fresh edit before publish',
  );
  expect(await page.evaluate('window.proxyRequest')).toEqual({
    mode: 'custom',
    url: 'http://127.0.0.1:7890',
    noProxy: 'localhost',
  });
  expect(
    await evalApp(page, "return (await backend.history.list('春天.md'))[0].id"),
  ).toBe('101');
});

test('library tree text shares one baseline within each level', async ({
  page,
}) => {
  await page.goto('/');
  await evalApp(
    page,
    "await backend.workspace.createDir('', 'folder');await backend.workspace.createArticle('folder')",
  );
  const folder = page.getByRole('button', { name: 'folder', exact: true });
  await expect(folder).toBeVisible();
  await folder.click();
  await expect(
    page.getByRole('button', { name: '未命名', exact: true }),
  ).toBeVisible();
  const alignment = await page.evaluate(() => {
    const textLeft = (element: Element) => {
      const node = [...element.childNodes].find(
        (child) =>
          child.nodeType === Node.TEXT_NODE && child.textContent?.trim(),
      );
      if (!node) return null;
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().left;
    };
    const rows = [...document.querySelectorAll('.tree .row')].map((row) => ({
      name: row.querySelector('.name')?.textContent,
      left: textLeft(row.querySelector('.name')!),
    }));
    return {
      library: textLeft(document.querySelector('.files .head h2')!),
      rows,
    };
  });
  const row = (name: string) =>
    alignment.rows.find((r) => r.name === name)?.left;
  expect(alignment.library).not.toBeNull();
  for (const left of [row('folder'), row('春天')]) {
    expect(left).not.toBeNull();
    expect(Math.abs(left! - alignment.library!)).toBeLessThanOrEqual(0.6);
  }
  expect(row('未命名')).not.toBeNull();
  expect(
    Math.abs(row('未命名')! - (alignment.library! + 15)),
  ).toBeLessThanOrEqual(0.6);
});

test('renaming a collapsed folder does not expand it', async ({ page }) => {
  await page.goto('/');
  await evalApp(
    page,
    "await backend.workspace.createDir('', 'folder');await backend.workspace.createArticle('folder')",
  );
  const folder = page.getByRole('button', { name: 'folder', exact: true });
  await expect(folder).toBeVisible();
  await expect(
    page.getByRole('button', { name: '未命名', exact: true }),
  ).toHaveCount(0);
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
  const rename = page.getByRole('textbox', { name: '新名称' });
  await expect(rename).toHaveValue('folder');
  await expect(
    page.getByRole('button', { name: '未命名', exact: true }),
  ).toHaveCount(0);
  await rename.press('Escape');
  await expect(folder).toBeVisible();
  await expect(
    page.getByRole('button', { name: '未命名', exact: true }),
  ).toHaveCount(0);
});

test('creating folders assigns unique default names inside the selection', async ({
  page,
}) => {
  await page.goto('/');
  await evalApp(page, "await backend.workspace.createDir('', 'folder')");
  const row = page.getByRole('button', { name: 'folder', exact: true });
  await expect(row).toBeVisible();
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
  const rename = page.getByRole('textbox', { name: '新名称' });
  await rename.fill('renamed-folder');
  await rename.press('Enter');
  const renamed = page.getByRole('button', {
    name: 'renamed-folder',
    exact: true,
  });
  await expect(renamed).toBeVisible();
  await expect(renamed).toHaveClass(/sel/);
  await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
  const create = page.getByRole('textbox', { name: '新名称' });
  await expect(create).toBeVisible();
  await expect(create).toHaveValue('未命名');
  await create.press('Escape');
  await renamed.click();
  await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
  await expect(create).toHaveValue('未命名 2');
  await create.fill('inside');
  await create.press('Enter');
  await expect
    .poll(() =>
      evalApp(
        page,
        "return (await backend.workspace.tree()).children.find(n=>n.path==='renamed-folder')?.children?.some(n=>n.path==='renamed-folder/inside')||false",
      ),
    )
    .toBe(true);
});

test('inline tree rename, menu delays, focus targets and hidden save failures', async ({
  page,
}) => {
  await page.goto('/');
  const row = page.getByRole('button', { name: '第二篇', exact: true });
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '新建', exact: true }).hover();
  await expect(
    page.getByRole('menuitem', { name: '新建文件夹', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
  const rename = page.getByRole('textbox', { name: '新名称' });
  await expect(rename).toBeVisible();
  await rename.fill('renamed');
  await rename.press('Enter');
  await expect(
    page.getByRole('button', { name: 'renamed', exact: true }),
  ).toBeVisible();
  await evalApp(
    page,
    "await backend.settings.set('core','statusBar.visible',false);backend.control.failNextSave('io');editorHost.insertMarkdown('unsaved error')",
  );
  await expect(
    page.locator('.toast').filter({ hasText: '无法读写文件' }),
  ).toBeVisible();
  let releaseTheme = () => {};
  const themeGate = new Promise<void>((resolve) => {
    releaseTheme = resolve;
  });
  await page
    .context()
    .route(
      '**/plugins/saffron.theme-dark/dist/theme.css**',
      async (route: any) => {
        await themeGate;
        await route.fulfill({
          body: readFileSync(
            path.join(pluginRoot, 'theme-dark/dist/theme.css'),
          ),
          contentType: 'text/css',
        });
      },
    );
  await page.evaluate(
    "import('/src/commands/index.ts').then(m=>m.execute('core.switchTheme'))",
  );
  await expect(page.getByRole('dialog', { name: '切换主题' })).toBeVisible();
  const initialTheme = await page.locator('#theme').getAttribute('href');
  const initialBackground = await page.evaluate(
    () => getComputedStyle(document.body).backgroundColor,
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '深色', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.classList.contains('theme-switching'),
      ),
    )
    .toBe(true);
  expect(await page.locator('#theme').getAttribute('href')).toBe(initialTheme);
  expect(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
  ).toBe(initialBackground);
  const durations = await page.evaluate(() =>
    [
      getComputedStyle(document.body).transitionDuration,
      getComputedStyle(document.querySelector('.writing')!).transitionDuration,
      getComputedStyle(document.querySelector('.statusbar')!)
        .transitionDuration,
    ].join(','),
  );
  expect(durations.split(',').every((x) => x === '0.28s')).toBe(true);
  releaseTheme();
  await expect(page.locator('#theme')).toHaveAttribute(
    'href',
    /saffron\.theme-dark/,
  );
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    )
    .not.toBe(initialBackground);
  let failLight = () => {};
  const lightGate = new Promise<void>((resolve) => {
    failLight = resolve;
  });
  await page
    .context()
    .route(
      '**/plugins/saffron.theme-light/dist/theme.css**',
      async (route: any) => {
        await lightGate;
        await route.abort();
      },
    );
  await page.evaluate(
    "import('/src/shell/index.ts').then(({setSetting})=>setSetting('core','theme','saffron.theme-light/light'))",
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelectorAll('link[href*="saffron.theme-light"]').length,
      ),
    )
    .toBe(1);
  failLight();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelectorAll('link[href*="saffron.theme-light"]').length,
      ),
    )
    .toBe(0);
  await expect(page.locator('#theme')).toHaveAttribute(
    'href',
    /saffron\.theme-dark/,
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.classList.contains('theme-switching'),
      ),
    )
    .toBe(false);
});
test('declarative controls submit complete values and card keyboard focus selects', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(
    `(async()=>{const {registry}=await import('/src/shell/index.ts');window.dialogValues=null;window.dialogActions=[];registry.dialog({title:'Controls',view:{type:'stack',children:[{type:'toggle',id:'enabled',value:false},{type:'select',id:'choice',value:'a',options:[{value:'a',label:'A'},{value:'b',label:'B'}]},{type:'segmented',id:'mode',value:'one',options:[{value:'one',label:'One'},{value:'two',label:'Two'}]},{type:'card',id:'card',selectable:true,children:[{type:'text',text:'Select card'}]}]},buttons:[{id:'submit',label:'Submit'}]}, {},result=>{window.dialogValues=result.values},action=>window.dialogActions.push(action));})()`,
  );
  const dialog = page.getByRole('dialog', { name: 'Controls' });
  await dialog.getByRole('switch').click();
  await dialog.getByRole('combobox').selectOption('b');
  await dialog.getByRole('button', { name: 'Two', exact: true }).click();
  await dialog.getByRole('button', { name: 'Select card' }).focus();
  await dialog.getByRole('button', { name: 'Submit' }).click();
  expect(await page.evaluate('window.dialogValues')).toMatchObject({
    enabled: true,
    choice: 'b',
    mode: 'two',
  });
  expect(
    await page.evaluate(
      'window.dialogActions.some(a=>a.nodeId==="card"&&a.action==="select")',
    ),
  ).toBe(true);
});

test('article selection keeps one moving highlight and can reverse mid-flight', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 520 });
  await page.emulateMedia({
    colorScheme: info.project.name === 'webkit' ? 'dark' : 'light',
    reducedMotion: 'no-preference',
  });
  await page.addInitScript(() => {
    const { files } = (window as any).__SAFFRON_SEED__.library;
    for (let i = 10; i < 35; i++) files[`归档/条目${i}.md`] = `条目${i}`;
    const state = {
      generation: 0,
      animations: [] as { generation: number; animation: Animation }[],
    };
    (window as any).__SAFFRON_SELECTION_ANIMATIONS__ = state;
    const nativeAnimate = Element.prototype.animate;
    Element.prototype.animate = function (
      this: Element,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      const animation = nativeAnimate.call(this, keyframes, options);
      if (this.classList.contains('tree-selection')) {
        state.generation += 1;
        state.animations.push({ generation: state.generation, animation });
        animation.pause();
      }
      return animation;
    };
  });
  await page.goto('/');
  const title = page.getByRole('textbox', { name: '文章标题' });
  await expect(title).toHaveText('春天的第一篇');
  const scroller = page.locator('.files .tree-scroll');
  const tree = scroller.locator('.tree-root');
  const highlight = tree.locator('.tree-selection');
  const first = tree.getByRole('button', { name: '春天', exact: true });
  const second = tree.getByRole('button', { name: '第二篇', exact: true });
  const selected = tree.locator('.row.sel');
  let generation = 0;
  const currentGeneration = () =>
    page.evaluate(
      () => (window as any).__SAFFRON_SELECTION_ANIMATIONS__.generation,
    );
  const frame = (time: number) =>
    highlight.evaluate(
      async (element, { time, generation }) => {
        const state = (window as any).__SAFFRON_SELECTION_ANIMATIONS__;
        const record = state.animations.findLast(
          (entry: { generation: number }) => entry.generation === generation,
        );
        const animation = record?.animation;
        if (!animation?.effect) {
          throw new Error(
            `Missing highlight animation generation ${generation}`,
          );
        }
        animation.pause();
        animation.currentTime = time;
        await animation.ready;
        const { x, y, width, height } = element.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          opacity: Number(getComputedStyle(element).opacity),
          duration: animation.effect.getTiming().duration,
        };
      },
      { time, generation },
    );
  const freshFrame = async (time: number) => {
    const previous = generation;
    await expect.poll(currentGeneration).toBeGreaterThan(previous);
    generation = await currentGeneration();
    return frame(time);
  };
  const frameAfter = async (action: () => Promise<void>, time: number) => {
    generation = await currentGeneration();
    await action();
    return freshFrame(time);
  };
  const settle = async () => {
    const result = await highlight.evaluate(async (element) => {
      for (const animation of element.getAnimations()) animation.finish();
      return {
        generation: (window as any).__SAFFRON_SELECTION_ANIMATIONS__.generation,
        top: element.getBoundingClientRect().top,
      };
    });
    generation = result.generation;
    return result.top;
  };

  await expect(highlight).toHaveCount(1);
  await expect(highlight).toBeVisible();
  const start = (await first.boundingBox())!;
  const end = (await second.boundingBox())!;
  expect(await settle()).toBeCloseTo(start.y, 1);
  const secondBackground = () =>
    second.evaluate((row) => getComputedStyle(row).backgroundColor);
  await second.hover();
  await expect.poll(secondBackground).not.toBe('rgba(0, 0, 0, 0)');
  const initial = await frameAfter(() => second.click(), 0);
  expect(await secondBackground()).toBe('rgba(0, 0, 0, 0)');
  await frame(50);
  expect(await secondBackground()).toBe('rgba(0, 0, 0, 0)');
  await expect(page.locator('.ProseMirror')).toHaveText('第二篇正文');
  expect(initial.duration).toBe(280);
  expect(initial.y).toBeCloseTo(start.y, 1);
  const midway = await frame(154);
  expect(midway.y).toBeGreaterThan(start.y);
  expect(midway.y).toBeLessThan(end.y);
  expect(midway.width / start.width).toBeGreaterThan(0.84);
  expect(midway.width / start.width).toBeLessThan(0.88);
  expect(midway.height).toBeGreaterThan(start.height);
  const screenshot = info.outputPath('article-highlight-in-motion.png');
  await page.screenshot({ path: screenshot });
  await info.attach('article-highlight-in-motion', { path: screenshot });

  const reverse = await frameAfter(() => first.click(), 0);
  expect(reverse.x).toBeCloseTo(midway.x, 1);
  expect(reverse.y).toBeCloseTo(midway.y, 1);
  expect(reverse.width).toBeCloseTo(midway.width, 1);
  expect(reverse.height).toBeCloseTo(midway.height, 1);
  expect(await settle()).toBeCloseTo(start.y, 1);
  await expect(title).toHaveText('春天的第一篇');

  await first.focus();
  const keyboard = await frameAfter(async () => {
    await page.keyboard.press('ArrowDown');
    await expect(second).toBeFocused();
  }, 0);
  expect(keyboard.duration).toBe(210);
  expect(await settle()).toBeCloseTo(end.y, 1);
  await expect(title).toHaveText('春天的第一篇');

  const folder = tree.getByRole('button', { name: '归档', exact: true });
  await folder.click();
  const last = tree.getByRole('button', { name: '条目34', exact: true });
  await last.focus();
  await expect(last).toBeFocused();
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  expect(await settle()).toBeCloseTo((await last.boundingBox())!.y, 1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() =>
      page.evaluate(
        () => matchMedia('(prefers-reduced-motion: reduce)').matches,
      ),
    )
    .toBe(true);
  const reduced = await frameAfter(async () => {
    await page.keyboard.press('ArrowUp');
    await expect(selected).toHaveText('条目33');
  }, 0);
  expect(reduced.duration).toBe(150);
  expect(reduced.y).toBeCloseTo((await selected.boundingBox())!.y, 1);
  const reducedEnd = await frame(75);
  expect(reducedEnd.y).toBeCloseTo(reduced.y, 1);
  expect(reducedEnd.opacity).toBeGreaterThan(reduced.opacity);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect
    .poll(() =>
      page.evaluate(
        () => matchMedia('(prefers-reduced-motion: reduce)').matches,
      ),
    )
    .toBe(false);
  const folding = await frameAfter(async () => {
    await folder.focus();
    await expect(selected).toHaveText('归档');
  }, 60);
  expect(folding.y).toBeGreaterThan((await folder.boundingBox())!.y);
  await folder.click();
  await expect(last).toBeHidden();
  expect(
    await scroller.evaluate(
      (element) => element.scrollHeight - element.clientHeight,
    ),
  ).toBe(0);
  expect(await settle()).toBeCloseTo((await folder.boundingBox())!.y, 1);
});
test('keyboard tree focus directs rename and trash to the focused row', async ({
  page,
}, info) => {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  await page.getByRole('button', { name: '春天', exact: true }).focus();
  await page.keyboard.press(
    info.project.name === 'webkit' ? 'ArrowDown' : 'Tab',
  );
  await expect(
    page.getByRole('button', { name: '第二篇', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('F2');
  await expect(page.getByRole('textbox', { name: '新名称' })).toHaveValue(
    '第二篇',
  );
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '第二篇', exact: true }).focus();
  await page.keyboard.press('Delete');
  await expect(
    page.getByRole('button', { name: '第二篇', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '春天', exact: true }),
  ).toBeVisible();
});

test('full host 100k-character input p95 stays under 50ms', async ({
  page,
}, info) => {
  const regressionProject =
    process.platform === 'win32' ? 'chromium' : 'webkit';
  test.skip(
    info.project.name !== regressionProject,
    'NF-3 browser regression uses Playwright WebKit on macOS/Linux and Chromium on Windows',
  );
  await page.goto('/');
  await evalApp(
    page,
    String.raw`await editorHost.ready;const body=('写'.repeat(100)+'\n\n').repeat(1000);backend.control.writeExternal('large.md','---\ntitle: 长文\n---\n'+body);await editorHost.openArticle('large.md');`,
  );
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '长文',
  );
  await page.evaluate(() => {
    (window as any).inputLatency = [];
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'a') return;
        const start = performance.now();
        requestAnimationFrame(() =>
          (window as any).inputLatency.push(performance.now() - start),
        );
      },
      { capture: true },
    );
  });
  for (const position of ['middle', 'end']) {
    await page.locator('.ProseMirror').evaluate((editor, position) => {
      const paragraphs = editor.querySelectorAll('p');
      const p =
        paragraphs[
          position === 'middle'
            ? Math.floor(paragraphs.length / 2)
            : paragraphs.length - 1
        ];
      const range = document.createRange();
      range.selectNodeContents(p);
      range.collapse(position === 'middle');
      editor.focus();
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      (window as any).inputLatency = [];
    }, position);
    for (let i = 0; i < 30; i++) await page.keyboard.type('a');
    await expect
      .poll(() => page.evaluate(() => (window as any).inputLatency.length))
      .toBe(30);
    const values: number[] = await page.evaluate(
      () => (window as any).inputLatency,
    );
    values.sort((a, b) => a - b);
    const p95 = values[Math.floor(values.length * 0.95)];
    await info.attach('full-host-input-' + position, {
      body: JSON.stringify({
        engine: info.project.name,
        position,
        p95,
        samples: values,
      }),
      contentType: 'application/json',
    });
    expect(p95).toBeLessThanOrEqual(50);
  }
  await expect
    .poll(() =>
      evalApp(page, "return (await backend.document.read('large.md')).body"),
    )
    .toContain('a'.repeat(30));
});

for (const theme of ['light', 'dark']) {
  test(`design baselines cover the remaining interfaces in ${theme}`, async ({
    page,
    context,
  }) => {
    test.setTimeout(180000);
    const capture = async (id: string, target = page) => {
      await target.evaluate(() => document.fonts.ready);
      if (await target.locator('.statusbar').count()) {
        const body = await evalApp(
          target,
          'return editorHost.getContent()?.body ?? null',
        );
        if (body !== null)
          await expect(target.locator('.statusbar')).toContainText(
            wordCount(parse(body)).toLocaleString('en-US') + ' 字',
          );
        else
          await expect(target.locator('.statusbar')).not.toContainText(
            /\d+ 字/,
          );
      }
      await expect(target).toHaveScreenshot(`${id}-${theme}.png`, {
        maxDiffPixelRatio: 0.001,
        animations: 'disabled',
      });
    };
    await page.addInitScript((plugin) => {
      (window as any).__SAFFRON_SEED__.plugins.push(plugin);
    }, apiPublishManifest());
    await page.goto('/');
    await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
      '春天的第一篇',
    );
    await evalApp(
      page,
      `await backend.settings.set('core','theme','saffron.theme-${theme}/${theme}')`,
    );
    await expect(page.locator('#theme')).toHaveAttribute(
      'href',
      new RegExp('theme-' + theme),
    );
    const textAlignment = await page.evaluate(() => {
      const textLeft = (element: Element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && !node.textContent?.trim()) node = walker.nextNode();
        if (!node) return null;
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().left;
      };
      const panel = [...document.querySelectorAll('.panel')].find(
        (p) => p.querySelector('.head h2')?.textContent === '便捷发布',
      );
      const add = panel?.querySelector('.btn.text');
      return {
        library: textLeft(document.querySelector('.files .head h2')!),
        row: textLeft(document.querySelector('.tree .row .name')!),
        panel: panel ? textLeft(panel.querySelector('.head h2')!) : null,
        add: add ? textLeft(add) : null,
      };
    });
    expect(textAlignment.library).not.toBeNull();
    expect(textAlignment.row).not.toBeNull();
    expect(textAlignment.panel).not.toBeNull();
    expect(textAlignment.add).not.toBeNull();
    expect(
      Math.abs(textAlignment.row! - textAlignment.library!),
    ).toBeLessThanOrEqual(0.6);
    expect(
      Math.abs(textAlignment.add! - textAlignment.panel!),
    ).toBeLessThanOrEqual(0.6);
    await capture('A1-main-B1-sidebar');
    await page.getByRole('button', { name: '文章列表', exact: true }).click();
    await page.getByRole('button', { name: '发布历史', exact: true }).click();
    await page.getByRole('button', { name: '便捷发布', exact: true }).click();
    await capture('A2-writing-only');
    await page.keyboard.press('ControlOrMeta+Shift+F');
    for (const selector of [
      '.topbar',
      '.activity',
      '.files',
      '.plugins',
      '.statusbar',
    ])
      await expect(page.locator(selector)).toBeHidden();
    await capture('A3-focus');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '文章列表', exact: true }).click();
    await page.getByRole('button', { name: '发布历史', exact: true }).click();
    await page.getByRole('button', { name: '便捷发布', exact: true }).click();
    await page
      .getByRole('button', { name: '春天', exact: true })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: '新建', exact: true }).hover();
    await expect(
      page.getByRole('menuitem', { name: '新建文件夹', exact: true }),
    ).toBeVisible();
    await capture('B2-tree-context-menu');
    await page.keyboard.press('Escape');
    await evalApp(
      page,
      `backend.control.writeExternal('格式.md',${JSON.stringify('---\ntitle: 文章排版\n---\n# 标题\n\n正文 **粗体**、*斜体*、~~删除线~~与 `code`。\n\n- [x] 已完成\n- [ ] 待完成\n\n| 左列 | 右列 |\n| :--- | ---: |\n| 内容 | 内容 |\n\n```js\nconst value = 1;\n```\n')});await editorHost.openArticle('格式.md')`,
    );
    await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
      '文章排版',
    );
    await capture('B3-editor-formatting');
    await evalApp(page, "await editorHost.openArticle('春天.md')");
    await capture('C1-empty-history');
    await evalApp(
      page,
      "await backend.history.add('春天.md',{platform:'wordpress',account:'author · wp.example',url:'https://wp.example/spring',status:'public',id:'101',at:'2026-11-27T14:02:00Z'})",
    );
    await expect(page.locator('.records')).toContainText('wp.example');
    await capture('C1-publish-history');
    await page.keyboard.press('ControlOrMeta+Shift+P');
    await capture('D1-command-palette');
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('dialog', { name: '命令面板', exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+p');
    await capture('D2-quick-open');
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('dialog', { name: '命令面板', exact: true }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: '添加', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await capture('D4-platform-picker');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'url 发布', exact: true })
      .click();
    const setupUrl = page
      .getByRole('dialog')
      .getByRole('textbox', { name: '网页 URL', exact: true });
    await expect(setupUrl).toHaveAttribute(
      'placeholder',
      'https://example.com/editor',
    );
    await setupUrl.fill('https://example.com/editor');
    await capture('D4-url-setup');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '取消', exact: true })
      .click();
    await page.getByRole('button', { name: '添加', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '测试 API', exact: true })
      .click();
    await capture('D4-account-picker');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '添加新账号', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: '选择新账号', exact: true }),
    ).toBeVisible();
    await capture('D4-account-picker-populated');
    await page.getByRole('button', { name: '选择新账号', exact: true }).click();
    await expect(page.locator('.card')).toContainText('测试 API');
    await capture('C2-api-publish-card');
    await expect(page.getByRole('button', { name: /一键发布/ })).toHaveCount(0);
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: '通用', exact: true }),
    ).toBeVisible();
    await capture('E1-general-settings');
    const updateGroup = page.locator('.sgroup').filter({
      has: page.getByRole('heading', { name: '更新', exact: true }),
    });
    await updateGroup.getByRole('button', { name: '自定义' }).click();
    await expect(
      updateGroup.getByRole('textbox', { name: '更新地址' }),
    ).toBeVisible();
    await capture('E1-custom-update-source');
    await page
      .locator('.snav')
      .getByRole('button', { name: /已安装插件/ })
      .click();
    await capture('E2-plugin-management');
    await page.getByRole('button', { name: '测试 API', exact: true }).click();
    await capture('E3-plugin-settings');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await evalApp(
      page,
      "window.originalSave=backend.document.save;backend.document.save=req=>new Promise(resolve=>window.completeSave=()=>window.originalSave(req).then(resolve));editorHost.insertMarkdown('保存状态。');void editorHost.flush().catch(()=>{})",
    );
    await expect(page.locator('.statusbar')).toContainText('正在保存');
    await capture('B4-saving');
    await evalApp(
      page,
      'backend.document.save=window.originalSave;await window.completeSave()',
    );
    await evalApp(
      page,
      "backend.document.save=async req=>{backend.control.failNextSave('io');return window.originalSave(req)};editorHost.insertMarkdown('重试状态。');void editorHost.flush().catch(()=>{})",
    );
    await expect(page.locator('.statusbar')).toContainText(
      '保存失败 · 无法读写文件',
    );
    await capture('B4-save-failed');
    await page
      .locator('.statusbar')
      .getByRole('button', { name: '详情' })
      .click();
    await expect(page.getByRole('dialog', { name: '保存失败' })).toBeVisible();
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await evalApp(
      page,
      'backend.document.save=window.originalSave;await editorHost.flush()',
    );
    await evalApp(
      page,
      "editorHost.insertMarkdown('冲突中的内容。');backend.control.writeExternal('春天.md','external edit')",
    );
    await expect(
      page.getByText('已在 Saffron 外修改', { exact: true }),
    ).toBeVisible();
    await capture('D6-conflict-B4-paused');
    await page
      .getByRole('button', { name: '保留当前版本', exact: true })
      .click();
    await page.evaluate(
      "import('/src/shell/index.ts').then(({registry})=>registry.notify({level:'error',title:'字数统计：插件无响应',detail:'Worker timeout',pluginId:'saffron.word-count'}))",
    );
    await expect(page.locator('.toast')).toBeVisible();
    await capture('D7-plugin-error');
    await page.getByRole('button', { name: '关闭通知', exact: true }).click();
    await page.getByRole('button', { name: '在独立窗口中打开' }).click();
    const external = await context.newPage();
    await seed(external);
    await external.setViewportSize({ width: 420, height: 640 });
    await external.goto(
      '/?window=plugin&plugin=saffron.quick-publish&view=cards&windowId=saffron.quick-publish/cards',
    );
    await evalApp(
      external,
      `await backend.settings.set('core','theme','saffron.theme-${theme}/${theme}')`,
    );
    await expect(external.locator('.card')).toBeVisible();
    await capture('C3-detached-publish-window', external);
    await external
      .getByRole('button', { name: '回到插件区', exact: true })
      .click();
    await external.close();
    await evalApp(page, 'await editorHost.closeArticle()');
    await capture('A4-2-library-without-article');
    const empty = await context.newPage();
    await seed(empty);
    await empty.addInitScript(
      ({ plugins, theme }) => {
        (window as any).__SAFFRON_SEED__ = {
          plugins,
          settings: { core: { theme: `saffron.theme-${theme}/${theme}` } },
        };
      },
      { plugins, theme },
    );
    await empty.goto('/');
    await expect(
      empty.getByRole('button', { name: '打开文件夹…', exact: true }),
    ).toBeVisible();
    await capture('A4-empty-start', empty);
    await empty.close();
  });
}

test('sidebar transitions keep the writing surface bottom stable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  });
  await page.addInitScript(() => {
    const seed = (window as any).__SAFFRON_SEED__;
    seed.appState.layout.panels = [
      { id: 'core.history', open: true, height: 300 },
    ];
    const start = document.startViewTransition?.bind(document);
    if (start) {
      document.startViewTransition = (update) => {
        const transition = start(update);
        (window as TransitionTestWindow).layoutTransition = transition;
        return transition;
      };
    }
  });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  await expect(page.locator('.writing')).toHaveCSS(
    'background-color',
    'rgb(28, 29, 32)',
  );
  const baseline = (await writingSurfacePixels(page)).bottom[1];
  expect(baseline).toBeGreaterThan(600);
  const supportsTransitions = await page.evaluate(
    () => !!document.startViewTransition,
  );
  const checkBottom = async (transitioning = false) => {
    const { bottom } = await writingSurfacePixels(page, transitioning);
    for (const y of bottom)
      expect(Math.abs(y - baseline)).toBeLessThanOrEqual(2);
  };
  const stopTransition = () =>
    page.evaluate(async () => {
      const transition = (window as TransitionTestWindow).layoutTransition;
      transition?.skipTransition();
      await transition?.finished;
    });
  const checkMotion = async () => {
    for (const time of [36, 95, 210]) {
      expect(await seekLayoutTransition(page, time)).toBe(true);
      await checkBottom(true);
    }
    await stopTransition();
  };
  const history = page.getByRole('button', { name: '发布历史', exact: true });
  const panel = page.getByRole('toolbar', { name: '发布历史' });
  const files = page.locator('.files');
  for (const [button, section] of [
    [history, panel],
    [page.getByRole('button', { name: '文章列表', exact: true }), files],
  ]) {
    for (const open of [false, true]) {
      await button.click();
      if (supportsTransitions) await checkMotion();
      if (open) await expect(section).toBeVisible();
      else await expect(section).toBeHidden();
      await checkBottom();
    }
  }

  if (supportsTransitions) {
    await history.click();
    expect(await seekLayoutTransition(page, 36)).toBe(true);
    await history.press('Space');
    await expect(panel).toBeVisible();
    await checkMotion();
    await checkBottom();

    const windowShell = page.locator('.window');
    for (const focus of [true, false]) {
      expect((await writingSurfacePixels(page)).cornerIsSurface).toBe(!focus);
      await page.keyboard.press('ControlOrMeta+Shift+F');
      expect(await seekLayoutTransition(page, 0)).toBe(true);
      expect((await writingSurfacePixels(page, true)).cornerIsSurface).toBe(
        !focus,
      );
      await stopTransition();
      if (focus) await expect(windowShell).toHaveClass(/\bfocus\b/);
      else await expect(windowShell).not.toHaveClass(/\bfocus\b/);
    }
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    delete (window as TransitionTestWindow).layoutTransition;
  });
  await history.click();
  await expect(panel).toBeHidden();
  expect(
    await page.evaluate(
      () => !!(window as TransitionTestWindow).layoutTransition,
    ),
  ).toBe(false);
  await checkBottom();
});

test('settings navigation keeps the article list position stable', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    (window as any).__SAFFRON_SEED__.appState.layout.articleList.width = 320;
    const start = document.startViewTransition?.bind(document);
    if (start) {
      document.startViewTransition = (update) => {
        const transition = start(update);
        (window as TransitionTestWindow).layoutTransition = transition;
        return transition;
      };
    }
  });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  if (!(await page.evaluate(() => !!document.startViewTransition))) return;
  const settings = page
    .locator('.activity')
    .getByRole('button', { name: '设置', exact: true });
  await expect(page.locator('.files')).toHaveCSS('width', '320px');
  const filesBox = (await page.locator('.files').boundingBox())!;
  const checkPair = async () => {
    expect(await seekLayoutTransition(page, 140)).toBe(true);
    const transition = await page.evaluate(() => {
      const group = getComputedStyle(
        document.documentElement,
        '::view-transition-group(files-pane)',
      );
      const origin = new DOMMatrix(group.transform);
      return {
        animations: document
          .getAnimations()
          .map(
            (animation) =>
              (animation.effect as KeyframeEffect | null)?.pseudoElement,
          ),
        x: origin.e,
        y: origin.f,
        width: Number.parseFloat(group.width),
        height: Number.parseFloat(group.height),
      };
    });
    expect(transition.animations).toContain(
      '::view-transition-old(files-pane)',
    );
    expect(transition.animations).toContain(
      '::view-transition-new(files-pane)',
    );
    expect(transition.x).toBeCloseTo(filesBox.x, 1);
    expect(transition.y).toBeCloseTo(filesBox.y, 1);
    expect(transition.width).toBeCloseTo(filesBox.width, 1);
    expect(transition.height).toBeCloseTo(filesBox.height, 1);
    await page.evaluate(async () => {
      const transition = (window as TransitionTestWindow).layoutTransition;
      transition?.skipTransition();
      await transition?.finished;
    });
  };

  await settings.click();
  await checkPair();
  await expect(page.locator('.snav')).toBeVisible();
  await settings.click();
  await checkPair();
  await expect(page.locator('.files')).toBeVisible();
});

test('toasts stay above layout transitions', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  });
  await page.addInitScript(() => {
    const layout = window.__SAFFRON_SEED__?.appState?.layout as
      | { panels: { id: string; open: boolean; height: number }[] }
      | undefined;
    if (layout)
      layout.panels = [{ id: 'core.history', open: true, height: 300 }];
    const start = document.startViewTransition?.bind(document);
    if (start) {
      document.startViewTransition = (update) => {
        const transition = start(update);
        (window as TransitionTestWindow).layoutTransition = transition;
        return transition;
      };
    }
  });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '文章标题' })).toHaveText(
    '春天的第一篇',
  );
  if (!(await page.evaluate(() => !!document.startViewTransition))) return;
  await page.evaluate(
    "import('/src/shell/index.ts').then(({registry})=>registry.notify({level:'error',title:'字数统计：插件无响应',detail:'Worker timeout',pluginId:'saffron.word-count'}))",
  );
  const toast = page.locator('.toast');
  await expect(toast).toBeVisible();
  await page.waitForFunction(
    () => document.querySelector('.toast')?.getAnimations().length === 0,
  );
  const box = await toast.boundingBox();
  if (!box) throw new Error('Toast is not visible');
  const baseline = await accentPixelsInBox(page, box);
  expect(baseline).toBeGreaterThan(0);

  const history = page.getByRole('button', { name: '发布历史', exact: true });
  const stopTransition = () =>
    page.evaluate(async () => {
      for (const animation of document.getAnimations()) animation.play();
      const transition = (window as TransitionTestWindow).layoutTransition;
      transition?.skipTransition();
      await transition?.finished;
    });
  const checkTransition = async (button: Locator) => {
    await button.click();
    expect(await seekLayoutTransition(page, 140)).toBe(true);
    try {
      expect(await accentPixelsInBox(page, box)).toBeGreaterThanOrEqual(
        baseline * 0.8,
      );
    } finally {
      await stopTransition();
    }
  };
  await checkTransition(history);
  await expect(page.getByRole('toolbar', { name: '发布历史' })).toBeHidden();
  await checkTransition(history);
  await expect(page.getByRole('toolbar', { name: '发布历史' })).toBeVisible();
  const settings = page.getByRole('button', { name: '设置', exact: true });
  await checkTransition(settings);
  await expect(page.locator('.settings')).toBeVisible();
  await checkTransition(settings);
  await expect(page.locator('.settings')).toBeHidden();
});

const marketCatalogSeed = {
  fetchedAt: '2026-01-01T00:00:00Z',
  stale: false,
  entries: [
    {
      id: 'saffron.wordpress',
      name: 'WordPress',
      author: 'saffron-project',
      description: '发布到自托管 WordPress 站点',
      type: 'publish',
      repository: 'https://github.com/saffron-project/saffron-plugin-wordpress',
      official: true,
      latest: {
        version: '1.3.0',
        apiVersion: 1,
        minAppVersion: '0.1.0',
        publishedAt: '2026-01-01T00:00:00Z',
        size: 1024,
      },
      state: 'none',
    },
    {
      id: 'community.tool',
      name: '社区工具',
      author: 'someone',
      description: '社区功能插件',
      type: 'feature',
      repository: 'https://github.com/someone/community-tool',
      official: false,
      latest: {
        version: '0.2.0',
        apiVersion: 1,
        minAppVersion: '0.1.0',
        publishedAt: '2026-01-01T00:00:00Z',
        size: 1024,
      },
      state: 'none',
    },
  ],
};
function addMarketSeed(page: Page, updates: unknown[] = []) {
  return page.addInitScript(
    ({ catalog, updates }) => {
      const seed = (window as any).__SAFFRON_SEED__;
      seed.market = {
        catalog,
        updates,
        readmes: {
          'saffron.wordpress': '## 安装\n\n[文档](https://example.com/docs)',
        },
      };
      if (updates.length)
        seed.plugins.push({
          id: 'saffron.wordpress',
          manifest: {
            id: 'saffron.wordpress',
            name: 'WordPress',
            version: '1.2.0',
            apiVersion: 1,
            type: 'publish',
            main: 'main.js',
          },
          source: 'user',
          version: '1.2.0',
          origin: { kind: 'official' },
          enabled: true,
          removable: true,
          locked: false,
        });
    },
    { catalog: marketCatalogSeed, updates },
  );
}

test('installed plugins show origin, version and apply updates', async ({
  page,
}) => {
  await addMarketSeed(page, [
    { id: 'saffron.wordpress', from: '1.2.0', to: '1.3.0', notify: false },
  ]);
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page
    .locator('.snav')
    .getByRole('button', { name: /已安装插件/ })
    .click();
  const row = page.locator('.plugin-row').filter({ hasText: 'WordPress' });
  await expect(row).toContainText('官方 · 1.2.0');
  await expect(page.locator('.snav')).toContainText('1');
  await row.getByRole('button', { name: '更新到 1.3.0' }).click();
  await expect(row).toContainText('官方 · 1.3.0');
  await expect(row.getByRole('button', { name: /更新到/ })).toHaveCount(0);
});

test('plugin market filters, confirms community installs and renders README', async ({
  page,
}) => {
  await addMarketSeed(page);
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('.snav').getByRole('button', { name: '插件市场' }).click();
  await expect(page.locator('.mrow')).toHaveCount(1);
  await expect(page.locator('.mrow')).toContainText('WordPress');
  await page.getByRole('button', { name: '社区', exact: true }).click();
  const row = page.locator('.mrow').filter({ hasText: '社区工具' });
  await expect(row).toContainText('社区功能插件');
  await row.getByRole('button', { name: '安装', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '安装社区插件' });
  await expect(dialog).toContainText('该插件未经 Saffron 审核');
  await dialog.getByRole('button', { name: '安装', exact: true }).click();
  await expect(row).toContainText('已安装');
  await row.click();
  await expect(page.getByRole('heading', { name: '社区工具' })).toBeVisible();
  await page.locator('button.back').click();
  await page.getByRole('button', { name: '官方', exact: true }).click();
  await page.locator('.mrow').filter({ hasText: 'WordPress' }).click();
  await expect(page.locator('.readme')).toContainText('安装');
  await expect(page.locator('.readme a')).toHaveAttribute(
    'href',
    'https://example.com/docs',
  );
});

test('URL install validates input, previews risk and installs after confirmation', async ({
  page,
}) => {
  await addMarketSeed(page);
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('.snav').getByRole('button', { name: '插件市场' }).click();
  await page.getByRole('button', { name: '从 URL 安装…' }).click();
  const dialog = page.getByRole('dialog', { name: '从 URL 安装' });
  await dialog.getByRole('textbox').fill('http://example.com/plugin.zip');
  await dialog.getByRole('textbox').press('Enter');
  await expect(dialog).toContainText('不是 https 地址');
  await expect(dialog.getByRole('textbox')).toHaveValue(
    'http://example.com/plugin.zip',
  );
  await dialog.getByRole('textbox').fill('https://example.com/plugin.zip');
  await dialog.getByRole('button', { name: '获取' }).click();
  await expect(dialog).toContainText('该插件未经 Saffron 审核');
  await dialog.getByRole('button', { name: '安装', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .locator('.snav')
    .getByRole('button', { name: /已安装插件/ })
    .click();
  await expect(
    page.locator('.plugin-row').filter({ hasText: 'URL 插件' }),
  ).toContainText('URL · 1.0.0');
});
