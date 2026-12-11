(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const params = new URLSearchParams(location.search);
  const screen = (params.get('s') || 'A1').toUpperCase();
  const root = document.documentElement;
  root.dataset.theme = params.get('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  // Reicon outlines are drawn on a 24px grid with 1.5px lines; at 18px they
  // shrink to 1.125px, so lines are widened by 0.5 grid units to render 1.5px.
  function icon(name, cls = '') {
    const raw = window.REICON[name];
    const inner = /stroke=/.test(raw)
      ? raw.replace(/stroke-width="[\d.]+"/g, 'stroke-width="2"')
      : raw.replace(/<path /g, '<path stroke="currentColor" stroke-width="0.5" stroke-linejoin="round" ');
    return `<span class="ico ${cls}"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true">${inner}</svg></span>`;
  }

  function hydrate(scope = document) {
    $$('[data-icon]', scope).forEach(el => {
      if (!el.querySelector(':scope > .ico')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    });
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------------------------------------------------------------- state

  const S = {
    files: true, history: true, publish: true, sample: false, detached: false, focus: false, settings: null,
    library: true, article: true, newDoc: null, save: 'saved', words: 1024, conflict: false,
    tableFocus: false, theme: 'system', statusbar: true,
    autoCheck: true, proxyMode: 'inherit', proxyUrl: 'http://127.0.0.1:7890', proxyBypass: 'localhost,127.0.0.1', updateChannel: 'stable', updateMode: 'default', updateUrl: 'https://example.com/{{channel}}/update.json', upd: 'avail', updErr: false, mTab: 'official', mType: '全部', mQuery: '', readme: 'ok', mState: 'ok', mDetail: null,
  };

  const tree = [
    { name: '随笔', open: true, kids: [{ name: '春天的第一篇', sel: true }, { name: '夏日随想' }] },
    { name: '技术', open: false, kids: [{ name: '用应用密码发布到 WordPress' }] },
    { name: '草稿', open: false, kids: [{ name: '未命名 2' }] },
    { name: '旅行札记' },
  ];

  const records = [
    { who: 'WordPress · baba.blog', meta: '2026-11-27 14:02 · 公开', url: 'baba.blog/2026/spring' },
    { who: 'WordPress · work.site', meta: '2026-11-20 09:15 · 草稿', url: 'work.site/wp-admin/post.php?post=128' },
  ];

  const allCards = [
    { id: 1, platform: 'WordPress', acct: 'baba.blog', mode: 'public', state: 'idle', last: '11-27 14:02', link: 'baba.blog/2026/spring' },
    { id: 2, platform: 'WordPress', acct: 'work.site', mode: 'draft', state: 'publishing', progress: '图片 2/5' },
    { id: 3, platform: 'WordPress', acct: 'old.site', mode: 'public', state: 'failed', reason: '401 应用密码无效', last: '10-02 08:00', link: 'old.site/spring' },
    { id: 4, platform: 'WordPress', acct: null, state: 'config' },
    { id: 5, platform: 'url 发布', acct: 'example.com/editor', copy: true, state: 'copied' },
  ];
  let cards = [allCards[0], { ...allCards[4], state: 'idle' }];
  const accounts = ['baba.blog', 'work.site'];
  const themeQ = params.get('theme') ? '&theme=' + params.get('theme') : '';

  // Built-in plugins follow the app version (MK-1); market and URL installs carry their own.
  const APP_VERSION = '0.1.0';
  const pluginList = [
    { name: '内置编辑器', type: '编辑器', on: true, locked: true },
    { name: '浅色主题', type: '主题', on: true },
    { name: '深色主题', type: '主题', on: true },
    { name: '图片', type: '功能', on: true },
    { name: '字数统计', type: '功能', on: true },
    { name: '便捷发布', type: '发布', on: true },
    { name: 'url 发布', type: '发布', on: true },
    { id: 'saffron.wordpress', name: 'WordPress', type: '发布', on: true, settings: 'wordpress', local: true, origin: '官方', ver: '1.2.0', update: '1.3.0' },
    { id: 'saffron.zhihu', name: '知乎', type: '发布', on: true, local: true, origin: '官方', ver: '0.3.1' },
    { id: 'community.juejin', name: '掘金', type: '发布', on: false, local: true, origin: 'URL', ver: '0.4.1', update: '0.5.0' },
    { id: 'example.sample', name: '示例插件', type: '功能', on: true, local: true, origin: '本地', ver: '0.0.3' },
  ].map(p => ({ origin: '内置', ver: APP_VERSION, ...p }));
  const market = [
    { id: 'saffron.wordpress', name: 'WordPress', author: 'saffron-project', ver: '1.3.0', type: '发布', official: true, updated: '2026-11-30', min: '0.2.0', repo: 'github.com/saffron-project/saffron-plugin-wordpress', desc: '发布到自托管 WordPress 站点，支持草稿与公开、分类与标签、图片上传。' },
    { id: 'saffron.ghost', name: 'Ghost', author: 'saffron-project', ver: '0.2.0', type: '发布', official: true, updated: '2026-11-12', min: '0.1.0', repo: 'github.com/saffron-project/saffron-plugin-ghost', desc: '通过 Admin API 发布到 Ghost 站点，本地图片自动上传。' },
    { id: 'saffron.zhihu', name: '知乎', author: 'saffron-project', ver: '0.3.1', type: '发布', official: true, updated: '2026-10-28', min: '0.1.0', repo: 'github.com/saffron-project/saffron-plugin-zhihu', desc: '把文章转换为知乎编辑器格式并复制，打开知乎写文章页。' },
    { id: 'saffron.theme-typora', name: 'Typora 主题', author: 'saffron-project', ver: '1.0.0', type: '主题', official: true, updated: '2026-09-02', min: '0.1.0', repo: 'github.com/saffron-project/saffron-theme-typora', desc: '' },
    { id: 'saffron.medium', name: 'Medium', author: 'saffron-project', ver: '0.1.0', type: '发布', official: true, updated: '2026-12-01', min: '0.3.0', repo: 'github.com/saffron-project/saffron-plugin-medium', desc: '发布到 Medium。', incompatible: true },
    { id: 'community.juejin', name: '掘金', author: 'someone', ver: '0.5.0', type: '发布', official: false, updated: '2026-12-02', min: '0.1.0', repo: 'github.com/someone/saffron-juejin', desc: '复制为掘金 Markdown 并打开掘金编辑器。' },
    { id: 'community.yuque', name: '语雀', author: 'lin', ver: '0.2.2', type: '发布', official: false, updated: '2026-11-20', min: '0.1.0', repo: 'github.com/lin/saffron-yuque', desc: '通过语雀开放 API 发布到知识库。' },
    { id: 'community.pomodoro', name: '番茄钟', author: 'tomato', ver: '1.1.0', type: '功能', official: false, updated: '2026-08-15', min: '0.1.0', repo: 'github.com/tomato/saffron-pomodoro', desc: '在底栏显示番茄钟。' },
    { id: 'community.solarized', name: 'Solarized 主题', author: 'ethan', ver: '0.9.0', type: '主题', official: false, updated: '2026-07-30', min: '0.1.0', repo: 'github.com/ethan/saffron-solarized', desc: '' },
  ].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const README = {
    'saffron.wordpress': `<h2>安装</h2><p>在 WordPress 后台「用户 → 个人资料」中创建应用密码，然后在 Saffron 的 WordPress 设置里添加站点地址、用户名与应用密码。</p>
      <h2>功能</h2><ul><li>草稿与公开两种发布状态，再次发布时更新原文章</li><li>front matter 中的 <code>categories</code>、<code>tags</code> 自动同步</li><li>本地图片上传到媒体库，同一图片只上传一次</li></ul>
      <h3>要求</h3><p>自托管 WordPress 5.6 及以上版本。详见 <a href="#" onclick="return false">项目主页</a>。</p>`,
    'saffron.ghost': `<h2>使用</h2><p>在 Ghost 后台「Integrations」中新建自定义集成，复制 Admin API Key 填入插件设置。</p><pre><code>https://your-site.ghost.io</code></pre>
      <p>本地图片会先上传到 Ghost，再替换文中地址。</p>`,
    'community.yuque': `<h2>语雀发布</h2><p>需要语雀个人访问令牌（Token），只申请「知识库」的读写权限即可。</p><blockquote><p>团队知识库需要管理员授权。</p></blockquote>`,
  };
  const installedOf = id => pluginList.find(p => p.id === id);
  const updatesCount = () => pluginList.filter(p => p.update).length;
  const enabled = name => { const p = pluginList.find(x => x.name === name); return !p || p.on; };
  const PANEL_PLUGIN = { publish: '便捷发布', sample: '示例插件' };
  const panelOn = id => id === 'history' ? S.history : !!S[id] && enabled(PANEL_PLUGIN[id]);

  // ---------------------------------------------------------------- continuous motion

  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function continuous(update) {
    const start = document.startViewTransition?.bind(document);
    if (!start || reducedMotion()) return update();
    const transition = start(() => update());
    transition.updateCallbackDone.catch(() => {});
    transition.finished.catch(() => {});
  }

  // ---------------------------------------------------------------- layout

  const win = $('#win');

  function apply() {
    if (!win.isConnected) return;
    const panels = layoutPanels();
    win.classList.toggle('no-files', !S.files);
    win.classList.toggle('no-plugins', !panels);
    win.classList.toggle('focus', S.focus);
    win.classList.toggle('settings-on', !!S.settings);
    win.classList.toggle('no-status', !S.statusbar || !S.library);
    moveSelection(null);
    $$('.act.plug').forEach(b => { b.style.display = S.library && enabled(b.dataset.pluginOf) ? '' : 'none'; });
    const isOn = t => t === 'files' ? S.files : panelOn(t) || (t === 'publish' && S.detached);
    $$('.act').forEach(b => b.classList.toggle('on', b.dataset.toggle === 'settings' ? !!S.settings : !S.settings && isOn(b.dataset.toggle)));
    renderCrumb();
  }

  // Visible panels stack in DOM order (draggable by title row); the last one
  // fills the remaining height and each other one gets a resize handle below.
  function layoutPanels() {
    const box = $('#plugins');
    $$('.hsplit', box).forEach(x => x.remove());
    const vis = $$('.panel', box).filter(p => { const v = panelOn(p.dataset.panel); p.style.display = v ? '' : 'none'; return v; });
    vis.forEach((p, i) => {
      const last = i === vis.length - 1;
      p.classList.toggle('grow', last);
      if (last) { p.style.height = ''; p.style.flex = ''; } else p.after(hsplit(p));
    });
    return vis.length > 0;
  }

  function hsplit(panel) {
    const sp = document.createElement('div');
    sp.className = 'hsplit';
    sp.addEventListener('pointerdown', e => {
      const start = e.clientY, h0 = panel.offsetHeight;
      sp.classList.add('drag');
      sp.setPointerCapture(e.pointerId);
      const move = ev => { panel.style.height = Math.max(120, h0 + ev.clientY - start) + 'px'; panel.style.flex = 'none'; };
      sp.addEventListener('pointermove', move);
      sp.addEventListener('pointerup', () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); }, { once: true });
    });
    return sp;
  }

  function renderCrumb() {
    const c = $('#crumb');
    const detail = S.settings === 'market' && market.find(m => m.id === S.mDetail);
    if (detail) c.innerHTML = `设置 / 插件市场 / <b>${esc(detail.name)}</b>`;
    else if (S.settings) c.innerHTML = `设置 / <b>${{ general: '通用', plugins: '已安装插件', market: '插件市场', wordpress: 'WordPress' }[S.settings]}</b>`;
    else if (!S.library) c.innerHTML = '<b>Saffron</b>';
    else if (!S.article) c.innerHTML = '<b>我的文章库</b>';
    else c.innerHTML = `我的文章库 / 随笔 / <b>${esc(S.newDoc || '春天的第一篇')}.md</b>`;
  }

  function toggle(name) {
    if (name === 'settings') return S.settings ? closeSettings() : openSettings('general');
    if (name === 'publish' && S.detached && pubWin && !pubWin.closed) return pubWin.focus();
    continuous(() => {
      if (S.settings) S.settings = null;
      S[name] = !S[name];
      apply();
    });
  }

  // ---------------------------------------------------------------- article list

  const list = $('#tree');
  const scroller = document.createElement('div');
  scroller.className = 'tree-scroll';
  list.before(scroller);
  scroller.append(list);
  const highlight = document.createElement('li');
  highlight.className = 'tree-selection';
  highlight.setAttribute('aria-hidden', 'true');
  highlight.hidden = true;
  list.append(highlight);
  let selectionMotion;
  let motionBottom;

  function moveSelection(current, duration = 280) {
    const selected = $('.row.sel', list);
    if (!selected || !list.offsetHeight) {
      selectionMotion?.cancel();
      highlight.hidden = true;
      return;
    }
    const origin = list.getBoundingClientRect().top;
    const row = selected.getBoundingClientRect();
    const y = row.top - origin;
    const transform = (top, width = 1, height = row.height) =>
      `translateY(${top}px) scale(${width}, ${height / row.height})`;
    const target = transform(y);
    const contentBottom = list.clientHeight;
    if (motionBottom !== undefined && motionBottom > contentBottom + 1) {
      selectionMotion?.cancel();
      motionBottom = undefined;
    }
    highlight.hidden = false;
    if (highlight.style.transform === target) return;
    highlight.style.transform = target;
    selectionMotion?.cancel();
    motionBottom = undefined;
    if (!current || !highlight.animate) return;
    if (reducedMotion()) {
      selectionMotion = highlight.animate([{ opacity: 0.55 }, { opacity: 1 }], 150);
      return;
    }
    if (current.bottom - origin > contentBottom + 1) return;
    motionBottom = Math.max(current.bottom, row.bottom) - origin;
    const distance = y - (current.top - origin);
    const stretch = Math.min(Math.abs(distance) * 0.3, row.height * 0.65);
    const middle = y - distance * 0.45 - (distance < 0 ? stretch : 0);
    selectionMotion = highlight.animate([
      { transform: transform(current.top - origin, current.width / highlight.offsetWidth, current.height) },
      { transform: transform(middle, 0.85, row.height + stretch), offset: 0.55 },
      { transform: target },
    ], { duration, easing: 'ease-in-out' });
  }

  function renderTree() {
    const row = (n, depth) => {
      const selection = n.sel ? ' sel' : '';
      const indent = 10 + depth * 15;
      if (n.kids) return `<li><button class="row${selection}" data-folder="${esc(n.name)}" aria-expanded="${n.open}" style="padding-left:${indent}px">${icon(n.open ? 'angle-down' : 'angle-right')}<span class="name">${esc(n.name)}</span></button>
         ${n.open ? `<ul>${n.kids.map(k => row(k, depth + 1)).join('')}</ul>` : ''}</li>`;
      return `<li><button class="row${selection}" data-file="${esc(n.name)}" style="padding-left:${indent}px"><span class="leaf"></span><span class="name">${esc(n.name)}</span></button></li>`;
    };
    const restoreFocus = list.contains(document.activeElement);
    const current = highlight.hidden ? null : highlight.getBoundingClientRect();
    const rows = S.library ? tree.map(n => row(n, 0)).join('') : '<li class="tree-empty"><button class="btn primary" data-cmd="打开文章库">打开文件夹…</button></li>';
    while (list.lastChild !== highlight) list.lastChild.remove();
    highlight.insertAdjacentHTML('afterend', rows);
    moveSelection(current);
    if (restoreFocus) $('.row.sel', list)?.focus({ preventScroll: true });
    $$('#files .head .ibtn').forEach(b => { b.style.display = S.library ? '' : 'none'; });
    $('#lib-name').textContent = S.library ? '我的文章库' : '';
  }

  function selectFile(name) {
    const walk = nodes => nodes.forEach(node => {
      node.sel = node.name === name;
      if (node.kids) walk(node.kids);
    });
    walk(tree);
  }

  function selectTreeRow(row, duration) {
    if (row.classList.contains('sel')) return;
    const current = highlight.hidden ? null : highlight.getBoundingClientRect();
    selectFile(row.dataset.folder ?? row.dataset.file);
    $('.row.sel', list)?.classList.remove('sel');
    row.classList.add('sel');
    moveSelection(current, duration);
  }

  function findNode(name, list = tree) {
    for (const n of list) {
      if (n.name === name) return n;
      const k = n.kids && findNode(name, n.kids);
      if (k) return k;
    }
  }

  list.addEventListener('focusin', e => {
    const row = e.target.closest('.row:focus-visible');
    if (row) selectTreeRow(row, 210);
  });

  list.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const row = e.target.closest('.row');
    if (!row) return;
    e.preventDefault();
    const rows = $$('.row', list);
    rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  });

  list.addEventListener('click', e => {
    const row = e.target.closest('.row');
    if (!row) return;
    selectTreeRow(row, e.detail === 0 ? 210 : 280);
    if (row.dataset.folder) {
      const folder = findNode(row.dataset.folder);
      folder.open = !folder.open;
      return renderTree();
    }
    if (row.dataset.file === '春天的第一篇' && S.newDoc) {
      S.newDoc = null;
      S.words = 1024;
      renderAll();
    }
  });

  $('#tree').addEventListener('contextmenu', e => {
    e.preventDefault();
    const r = e.target.closest('.row');
    openMenu(r ? fileMenu() : blankMenu(), e.clientX, e.clientY);
  });

  $('#files').addEventListener('contextmenu', e => {
    if (e.target.closest('#tree .row')) return;
    e.preventDefault();
    openMenu(blankMenu(), e.clientX, e.clientY);
  });

  const blankMenu = () => [{ label: '新建文章', key: '⌘N' }, { label: '新建文件夹' }];
  const fileMenu = () => [
    { label: '新建', sub: blankMenu() },
    { label: '重命名', key: 'F2' },
    { label: '删除' },
    { sep: true },
    { label: '在访达中显示' },
  ];

  // ---------------------------------------------------------------- writing area

  const IMG = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 340"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#DCE3EA"/><stop offset="1" stop-color="#F3EEE6"/></linearGradient></defs><rect width="680" height="340" fill="url(#g)"/><path d="M0 270 Q170 230 340 262 T680 250 V340 H0Z" fill="#C9CFC4"/><path d="M420 340 C430 250 440 180 470 120" stroke="#6B5B4E" stroke-width="6" fill="none"/><path d="M455 160 C500 150 520 120 540 100" stroke="#6B5B4E" stroke-width="4" fill="none"/>' + [[470,112],[540,96],[500,140],[452,150],[520,124],[488,104]].map(([x, y], i) => `<g transform="translate(${x} ${y}) rotate(${i * 37})"><ellipse rx="9" ry="20" fill="#FBF6F1"/><ellipse rx="9" ry="20" fill="#F3E3E8" transform="rotate(60)"/><ellipse rx="8" ry="18" fill="#FFFFFF" transform="rotate(-60)"/></g>`).join('') + '</svg>');

  function renderWriting() {
    const w = $('#writing');
    if (!S.library) {
      w.innerHTML = `<div class="empty"><button class="btn primary" data-cmd="打开文章库">打开文件夹…</button></div>`;
      return;
    }
    if (!S.article) {
      w.innerHTML = `<div class="empty"><button class="btn" data-cmd="新建文章">新建文章</button><button class="btn" data-cmd="快速打开文章">快速打开</button></div>`;
      return;
    }
    const conflict = S.conflict ? `<div class="conflict">${icon('alert-circle')}<b>已在 Saffron 外修改</b>
      <button class="btn sm" data-resolve>使用磁盘版本</button><button class="btn sm" data-resolve>保留当前版本</button></div>` : '';
    const tbar = S.tableFocus ? `<div class="tbar" role="toolbar">
      <button class="on" title="左对齐">左</button><button title="居中">中</button><button title="右对齐">右</button><span class="sp"></span>
      <button>+行</button><button>+列</button><button>−行</button><button>−列</button></div>` : '';
    if (S.newDoc) {
      w.innerHTML = '<article class="doc"><h1 class="title" contenteditable="true" spellcheck="false" data-ph="标题"></h1></article>';
      return;
    }
    w.innerHTML = `<article class="doc">${conflict}
      <h1 class="title" contenteditable="true" spellcheck="false">春天的第一篇</h1>
      <p>三月的风还带着凉意，楼下那棵玉兰却已经开了。每年这个时候，我都会写一篇长一点的文章，记下这一季想做的事，也记下那些<strong>还没想清楚</strong>的事。</p>
      <p>今年的变化是，博客从旧主机搬到了 <a href="#">WordPress</a>，文章仍然是本地的 <em>Markdown</em> 文件 <code>.md</code>，写完以后一次发到几个站点，<del>不再逐个复制粘贴</del>。</p>
      <figure><img src="${IMG}" alt="玉兰"></figure>
      <h1>计划</h1>
      <h2>想做的三件事</h2>
      <ol><li>每天早起写作一小时</li><li>读完《瓦尔登湖》</li><li>把旧文章整理成合集</li></ol>
      <ul><li>周末去植物园</li><li>给旧照片补上说明</li></ul>
      <blockquote><p>写作不是为了被看见，而是为了看见。</p></blockquote>
      <h2>进度</h2>
      <h3>三月</h3>
      <ul class="tasks"><li class="task done"><i></i><span>迁移博客到 WordPress</span></li><li class="task"><i></i><span>为每个站点创建应用密码</span></li></ul>
      <div class="table" id="table">${tbar}<table>
        <thead><tr><th>事项</th><th class="c">开始</th><th class="r">完成</th></tr></thead>
        <tbody><tr><td><strong>早起写作</strong></td><td class="c">3 月 1 日</td><td class="r">12 / 30</td></tr>
        <tr><td>读书</td><td class="c">3 月 8 日</td><td class="r">2 / 9</td></tr>
        <tr><td><a href="#">合集</a></td><td class="c">4 月</td><td class="r">0 / 1</td></tr></tbody></table></div>
      <pre class="zone"><span class="tools intent">ts<button class="ibtn" data-icon="copy" data-tip="复制"></button></span><code><span class="tok-k">const</span> post = <span class="tok-k">await</span> wp.posts.create({
  title: article.title,
  status: <span class="tok-k">"publish"</span>,
});</code></pre>
      <hr>
      <figure class="missing">${icon('image')}玉兰-远景.jpg</figure>
      <p>剩下的，等四月再写。</p>
    </article>`;
    hydrate(w);
  }

  let saveTimer;
  $('#writing').addEventListener('input', () => {
    if (S.save === 'paused') return;
    S.save = 'saving';
    renderStatus();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { S.save = 'saved'; renderStatus(); }, 800);
  });

  $('#status').addEventListener('click', e => {
    if (!e.target.closest('[data-save-detail]')) return;
    showLayer(`<div class="dialog" role="alertdialog"><h2>保存失败</h2>
      <p class="msg">ENOSPC: no space left on device, write '~/Writing/随笔/春天的第一篇.md'</p>
      <div class="foot"><button class="btn" data-x>关闭</button></div></div>`);
    $('[data-x]', layer).onclick = hideLayer;
  });

  $('#writing').addEventListener('click', e => {
    if (e.target.closest('[data-resolve]')) { S.conflict = false; S.save = 'saved'; renderWriting(); renderStatus(); }
  });

  // ---------------------------------------------------------------- plugin panels

  function renderHistory() {
    const list = screen === 'C1-EMPTY' ? [] : records;
    $('#history').innerHTML = list.length
      ? `<ul class="records">${list.map(r => `<li><span class="who">${esc(r.who)}</span><span class="meta">${esc(r.meta)}</span><a href="#">${esc(r.url)}</a></li>`).join('')}</ul>`
      : '<p class="none">暂无记录</p>';
  }

  function cardHTML(c) {
    const st = (ic, text, extra = '', cls = '') => `<div class="status ${cls}">${icon(ic, ic === 'refresh' ? 'spin' : '')}<span>${esc(text)}</span>${extra}</div>`;
    const open = c.link ? '<a href="#">打开</a>' : '';
    const row = c.state === 'publishing' ? st('refresh', `发布中 · ${c.progress}`)
      : c.state === 'failed' ? st('x-circle', c.reason, c.last ? `<span class="end"><span>${esc(c.last)}</span>${open}</span>` : '', 'fail')
      : c.state === 'copied' ? st('check', '已复制')
      : c.state === 'config' ? st('alert-circle', '需要配置账号')
      : c.last ? st('check', c.last, open) : st('send', '待发布');
    const btn = c.copy ? '复制' : c.state === 'config' ? '配置' : c.state === 'failed' ? '重试' : '发布';
    const busy = c.state === 'publishing' ? ' disabled' : '';
    const seg = c.copy || c.state === 'config' ? '' : `<div class="seg" role="radiogroup">
      <button class="${c.mode === 'draft' ? 'on' : ''}" data-mode="draft"${busy}>草稿</button><button class="${c.mode === 'public' ? 'on' : ''}" data-mode="public"${busy}>公开</button></div>`;
    const who = `<div class="who"><h3>${esc(c.platform)}</h3>${c.acct ? `<span class="acct">${esc(c.acct)}</span>` : ''}<button class="ibtn more" data-icon="more-h" data-card-menu="${c.id}" aria-label="更多"></button></div>`;
    const acts = `<div class="acts">${seg}<button class="btn sm" data-publish="${c.id}"${busy}>${btn}</button></div>`;
    return `<div class="card zone" data-card="${c.id}">${who}${row}${acts}</div>`;
  }

  function renderPublish(target = $('#publish')) {
    const vis = cards.filter(c => enabled(c.platform));
    target.innerHTML = `<div class="cards">${vis.map(cardHTML).join('')}</div>
      <div class="pfoot"><button class="add" data-add-card>添加${icon('plus')}</button></div>`;
    hydrate(target);
  }

  document.addEventListener('click', e => {
    const t = e.target;
    const mode = t.closest('[data-mode]');
    if (mode) {
      const c = cards.find(x => x.id === +mode.closest('[data-card]').dataset.card);
      c.mode = mode.dataset.mode;
      return refreshPublish();
    }
    const pub = t.closest('[data-publish]');
    if (pub) return publishCard(+pub.dataset.publish);
    const more = t.closest('[data-card-menu]');
    if (more) {
      const r = more.getBoundingClientRect();
      const c = cards.find(x => x.id === +more.dataset.cardMenu);
      const items = c.copy ? [] : [{ label: '账号设置', act: () => openSettings('wordpress') }];
      items.push({ label: '删除卡片', act: () => { cards = cards.filter(x => x.id !== c.id); refreshPublish(); } });
      return openMenu(items, r.right - 216, r.bottom + 6);
    }
    if (t.closest('[data-add-card]')) return dialogAddCard();
    const cmd = t.closest('[data-cmd]');
    if (cmd) return run(cmd.dataset.cmd);
    const close = t.closest('[data-close]');
    if (close) return continuous(() => { S[close.dataset.close] = false; apply(); });
    if (t.closest('[data-detach]')) {
      pubWin = window.open('?s=C3&from=main&theme=' + root.dataset.theme, 'saffron-publish', 'width=420,height=860');
      S.publish = false; S.detached = true;
      return apply();
    }
    const act = t.closest('.act');
    if (act) return toggle(act.dataset.toggle);
  });

  function refreshPublish() { if ($('#publish')) renderPublish(); }

  // ---------------------------------------------------------------- detached publish window (C3)
  //
  // The panel moves between the plugin area and its own window: only one of
  // them shows it, and the cards travel with it via postMessage.

  let pubWin = null;
  addEventListener('message', e => {
    const m = e.data || {};
    if (m.saffron === 'hello') return e.source.postMessage({ saffron: 'cards', cards }, '*');
    if (m.saffron === 'theme') { applyThemeValue(m.theme); return; }
    if (m.saffron === 'settings') { window.focus(); return openSettings(m.page); }
    if (m.saffron === 'cards') { cards = m.cards; return refreshPublish(); }
    if (m.saffron === 'dock' || m.saffron === 'closed') {
      cards = m.cards; S.detached = false; pubWin = null;
      if (m.saffron === 'dock') { S.publish = true; if (S.settings) S.settings = null; }
      refreshPublish(); apply();
    }
  });
  addEventListener('pagehide', () => { if (pubWin && !pubWin.closed) pubWin.close(); });

  function publishCard(id) {
    const c = cards.find(x => x.id === id);
    if (c.state === 'config') return openSettings('wordpress');
    if (c.copy) { c.state = 'copied'; return refreshPublish(); }
    Object.assign(c, { state: 'publishing', progress: '图片 0/2' });
    refreshPublish();
    setTimeout(() => { c.progress = '图片 2/2'; refreshPublish(); }, 700);
    setTimeout(() => { Object.assign(c, { state: 'idle', last: '刚刚', link: c.link || `${c.acct}/2026/spring` }); refreshPublish(); }, 1500);
  }

  // ---------------------------------------------------------------- status bar

  function renderStatus() {
    const left = {
      saved: '<span>已保存</span>',
      saving: '<span>保存中…</span>',
      failed: `<span class="fail">${icon('x-circle')}保存失败 · 磁盘已满<button data-save-detail>详情</button></span>`,
      paused: '<span>自动保存已暂停</span>',
    }[S.save];
    if (!win.isConnected) return;
    $('#status').innerHTML = `${S.library && S.article ? left : ''}<span class="grow"></span>${S.article && S.library ? `<span>${S.words.toLocaleString('en-US')} 字</span>` : ''}`;
  }

  // ---------------------------------------------------------------- settings

  // Settings live in the main window; the detached publish window forwards there.
  function openSettings(page) {
    if (!win.isConnected) {
      const main = params.get('from') === 'main' && window.opener;
      if (main) main.postMessage({ saffron: 'settings', page }, '*');
      else location.href = '?s=' + { general: 'E1', plugins: 'E2', market: 'E4', wordpress: 'E3' }[page] + themeQ;
      return;
    }
    continuous(() => { if (page !== 'market') S.mDetail = null; S.settings = page; renderSettings(); apply(); });
  }
  function closeSettings() { continuous(() => { S.settings = null; apply(); }); }

  function renderSettings(filter = '') {
    if (S.settings === 'wordpress' && !enabled('WordPress')) S.settings = 'plugins';
    const nav = [['general', '通用', ['文章库', '主题', '编辑器插件', '显示底栏', '自动检查更新', '代理', '代理地址', '绕过代理', '检查更新', '更新通道', '更新源', '更新地址']], ['plugins', '已安装插件', pluginList.map(p => p.name)], ['market', '插件市场', []], null, ...(enabled('WordPress') ? [['wordpress', 'WordPress', ['账号', '添加账号']]] : [])];
    const match = item => !filter || item[1].includes(filter) || item[2].some(k => k.includes(filter));
    const count = id => id === 'plugins' && updatesCount() ? `<span class="n">${updatesCount()}</span>` : '';
    const grp = items => items.filter(match).map(([id, label]) => `<div class="row${S.settings === id ? ' sel' : ''}" data-page="${id}">${label}${count(id)}</div>`).join('');
    const cut = nav.indexOf(null);
    $('#snav').innerHTML = `<label class="search">${icon('search')}<input id="sfind" placeholder="搜索设置" value="${esc(filter)}"></label>
      <div class="grp">${grp(nav.slice(0, cut))}</div><div class="grp">${grp(nav.slice(cut + 1))}</div>`;
    const theme = S.theme;
    const pages = {
      general: `<div class="top"><h1>通用</h1></div>
        <div class="sgroup"><h2>文章库</h2><div class="srow"><span class="lbl">当前文章库</span><span class="val">~/Writing</span><button class="btn">更改…</button></div></div>
        <div class="sgroup"><h2>外观</h2><div class="srow"><span class="lbl">主题</span><div class="seg" data-theme-seg>
          ${[['system', '跟随系统'], ['light', '浅色', '浅色主题'], ['dark', '深色', '深色主题']].filter(o => !o[2] || enabled(o[2])).map(([k, l]) => `<button class="${theme === k ? 'on' : ''}" data-set-theme="${k}">${l}</button>`).join('')}</div></div></div>
        <div class="sgroup"><h2>编辑器</h2><div class="srow"><span class="lbl">编辑器插件</span><button class="select">内置编辑器${icon('angle-down')}</button></div></div>
        <div class="sgroup"><h2>界面</h2><div class="srow"><span class="lbl">显示底栏</span><button class="switch${S.statusbar ? ' on' : ''}" data-statusbar role="switch" aria-checked="${S.statusbar}"></button></div></div>
        <div class="sgroup"><h2>插件</h2><div class="srow"><span class="lbl">自动检查更新</span><button class="switch${S.autoCheck ? ' on' : ''}" data-autocheck role="switch" aria-checked="${S.autoCheck}"></button></div></div>
        <div class="sgroup"><h2>网络</h2><div class="srow"><span class="lbl">代理</span><div class="seg">${[['inherit', '跟随环境'], ['direct', '不使用'], ['custom', '自定义']].map(([k, l]) => `<button class="${S.proxyMode === k ? 'on' : ''}" data-proxy-mode="${k}">${l}</button>`).join('')}</div></div>
          ${S.proxyMode === 'custom' ? `<div class="srow"><span class="lbl">代理地址</span><input class="input setting-input" value="${esc(S.proxyUrl)}" aria-label="代理地址" data-proxy-url></div><div class="srow"><span class="lbl">绕过代理</span><input class="input setting-input" value="${esc(S.proxyBypass)}" aria-label="绕过代理" data-proxy-bypass></div>` : ''}</div>
        <div class="sgroup"><h2>更新</h2><div class="srow"><span class="lbl">当前版本</span><span class="val">1.2.3</span><button class="btn">检查更新</button></div>
          <div class="srow"><span class="lbl">更新通道</span><div class="seg">${[['stable', '稳定版'], ['nightly', '预发布版']].map(([k, l]) => `<button class="${S.updateChannel === k ? 'on' : ''}" data-update-channel="${k}">${l}</button>`).join('')}</div></div>
          <div class="srow"><span class="lbl">更新源</span><div class="seg">${[['default', '默认'], ['custom', '自定义']].map(([k, l]) => `<button class="${S.updateMode === k ? 'on' : ''}" data-update-mode="${k}">${l}</button>`).join('')}</div></div>
          ${S.updateMode === 'custom' ? `<div class="srow"><span class="lbl">更新地址</span><input class="input setting-input" value="${esc(S.updateUrl)}" aria-label="更新地址" data-update-url></div>` : ''}</div>`,
      plugins: `<div class="top"><h1>已安装插件</h1><button class="btn sm text" data-check>检查更新</button><button class="btn sm" data-install-menu>安装${icon('angle-down')}</button></div>
        ${updateLine()}
        ${pluginList.map(p => `<div class="srow plugin-row zone${p.pin ? ' pin' : ''}" data-row="${esc(p.name)}"><span class="lbl"><span class="nm">${p.name}</span><span class="meta">${p.origin} · ${p.ver}</span></span>
          ${p.update ? `<button class="btn sm text" data-update="${esc(p.name)}"${p.updating ? ' disabled' : ''}>${p.updating ? '更新中…' : '更新到 ' + p.update}</button>` : ''}
          ${p.settings ? `<button class="btn sm text" data-page="${p.settings}">设置</button>` : ''}${p.local ? '<button class="btn sm text">卸载</button>' : ''}
          <span class="type">${p.type}</span><span class="slot">${p.locked ? icon('lock') : ''}</span><button class="switch${p.on ? ' on' : ''}" role="switch" aria-checked="${p.on}"${p.locked ? ' disabled' : ''} data-plugin="${p.name}"></button></div>`).join('')}`,
      market: S.mDetail ? marketDetail() : marketList(),
      wordpress: `<div class="top"><h1>WordPress</h1></div>
        <div class="sgroup"><h2>账号</h2>
          ${accounts.map(s => `<div class="srow zone"><span class="lbl">baba · ${s}</span><button class="btn sm text">删除</button></div>`).join('')}
          <button class="add" data-new-account>${icon('plus')}添加账号</button></div>`,
    };
    $('#spage').innerHTML = pages[S.settings] || '';
    hydrate($('#settings'));
  }

  $('#settings').addEventListener('input', e => {
    if (e.target.id === 'mq') {
      S.mQuery = e.target.value;
      renderSettings();
      const f = $('#mq'); f.focus(); f.setSelectionRange(S.mQuery.length, S.mQuery.length);
      return;
    }
    if (e.target.id !== 'sfind') return;
    const v = e.target.value;
    renderSettings(v);
    const f = $('#sfind'); f.focus(); f.setSelectionRange(v.length, v.length);
  });

  $('#settings').addEventListener('change', e => {
    if (e.target.matches('[data-proxy-url]')) S.proxyUrl = e.target.value;
    if (e.target.matches('[data-proxy-bypass]')) S.proxyBypass = e.target.value;
    if (e.target.matches('[data-update-url]')) S.updateUrl = e.target.value;
  });

  $('#settings').addEventListener('click', e => {
    const t = e.target;
    const page = t.closest('[data-page]');
    if (page) return openSettings(page.dataset.page);
    const th = t.closest('[data-set-theme]');
    if (th) { S.theme = th.dataset.setTheme; setTheme(); return renderSettings(); }
    if (t.closest('[data-statusbar]')) { S.statusbar = !S.statusbar; apply(); return renderSettings(); }
    if (t.closest('[data-autocheck]')) { S.autoCheck = !S.autoCheck; return renderSettings(); }
    const proxyMode = t.closest('[data-proxy-mode]');
    if (proxyMode) { S.proxyMode = proxyMode.dataset.proxyMode; return renderSettings(); }
    const updateChannel = t.closest('[data-update-channel]');
    if (updateChannel) { S.updateChannel = updateChannel.dataset.updateChannel; return renderSettings(); }
    const updateMode = t.closest('[data-update-mode]');
    if (updateMode) { S.updateMode = updateMode.dataset.updateMode; return renderSettings(); }
    if (t.closest('[data-check]')) return checkUpdates();
    if (t.closest('[data-update-all]')) return pluginList.filter(p => p.update && !p.updating).forEach(updatePlugin);
    const up = t.closest('[data-update]');
    if (up && !up.disabled) return updatePlugin(pluginList.find(p => p.name === up.dataset.update));
    const im = t.closest('[data-install-menu]');
    if (im) { const r = im.getBoundingClientRect(); return openMenu([{ label: '从 URL 安装…', act: () => dialogUrl() }, { label: '从文件夹安装…' }], r.left, r.bottom + 6); }
    const tab = t.closest('[data-mtab]');
    if (tab) { S.mTab = tab.dataset.mtab; return renderSettings(); }
    const ty = t.closest('[data-mtype]');
    if (ty) { S.mType = ty.dataset.mtype; return renderSettings(); }
    if (t.closest('[data-murl]')) return dialogUrl();
    if (t.closest('[data-rretry]')) { S.readme = 'loading'; renderSettings(); return setTimeout(() => { S.readme = 'ok'; renderSettings(); }, 700); }
    if (t.closest('[data-mretry]')) { S.mState = 'loading'; renderSettings(); return setTimeout(() => { S.mState = 'ok'; renderSettings(); }, 700); }
    const mi = t.closest('[data-minstall]');
    if (mi) {
      const m = market.find(x => x.id === mi.dataset.minstall);
      return !m.official && !installedOf(m.id) ? dialogRisk(m) : marketInstall(m.id);
    }
    if (t.closest('[data-mback]')) return continuous(() => { S.mDetail = null; renderSettings(); apply(); });
    const det = t.closest('[data-detail]');
    if (det) return continuous(() => { S.mDetail = det.dataset.detail; renderSettings(); apply(); $('#settings .spage').scrollTop = 0; });
    const pl = t.closest('[data-plugin]');
    if (pl && !pl.disabled) { const p = pluginList.find(x => x.name === pl.dataset.plugin); p.on = !p.on; return pluginsChanged(); }
    if (t.closest('[data-new-account]')) return dialogAccount({ from: 'settings' });
  });

  function updateLine() {
    const fail = msg => `<div class="supd"><span class="fail">${icon('x-circle')}${msg}</span><button class="btn sm text" data-check>重试</button></div>`;
    if (S.upd === 'checking') return '<div class="supd">检查更新中…</div>';
    if (S.upd === 'error') return fail('检查失败 · 网络不可用');
    const n = updatesCount();
    if (n) return `<div class="supd"><span class="grow">${n} 个可更新</span><button class="btn sm" data-update-all>全部更新</button></div>`;
    if (S.upd === 'latest') return '<div class="supd">已是最新</div>';
    return '';
  }

  function checkUpdates() {
    S.upd = 'checking';
    renderSettings();
    setTimeout(() => { S.upd = updatesCount() ? 'avail' : 'latest'; renderSettings(); }, 800);
  }

  function updatePlugin(p) {
    p.updating = true;
    renderSettings();
    setTimeout(() => {
      Object.assign(p, { ver: p.update, update: null, updating: false });
      if (S.settings) renderSettings();
    }, 900);
  }

  function marketState(m) {
    const p = installedOf(m.id);
    if (m.incompatible) return 'incompatible';
    if (!p) return 'none';
    return p.update ? 'update' : 'installed';
  }

  function marketAction(m, big = false) {
    const st = marketState(m), p = installedOf(m.id);
    if (m.busy) return `<button class="btn ${big ? '' : 'sm'}" disabled>${st === 'update' ? '更新中…' : '安装中…'}</button>`;
    if (st === 'none') return `<button class="btn ${big ? 'primary' : 'sm'}" data-minstall="${m.id}">安装</button>`;
    if (st === 'update') return `<button class="btn ${big ? '' : 'sm'}" data-minstall="${m.id}">${big ? '更新到 ' + p.update : '更新'}</button>`;
    if (big) return '';
    return `<span class="state">${st === 'installed' ? '已安装' : '不兼容'}</span>`;
  }

  function marketList() {
    const q = S.mQuery.trim().toLowerCase();
    const rows = market.filter(m => m.official === (S.mTab === 'official'))
      .filter(m => S.mType === '全部' || m.type === S.mType)
      .filter(m => !q || [m.name, m.author, m.id, m.desc].some(v => v.toLowerCase().includes(q)));
    const head = `<div class="top"><h1>插件市场</h1><button class="btn sm" data-murl>从 URL 安装…</button></div>
      <div class="mbar"><label class="search">${icon('search')}<input id="mq" placeholder="搜索插件" value="${esc(S.mQuery)}" autocomplete="off" spellcheck="false"></label><span class="grow"></span>
      <div class="seg">${[['official', '官方'], ['community', '社区']].map(([k, l]) => `<button class="${S.mTab === k ? 'on' : ''}" data-mtab="${k}">${l}</button>`).join('')}</div></div>
      <div class="mtypes"><div class="seg">${['全部', '功能', '发布', '主题', '编辑器'].map(k => `<button class="${S.mType === k ? 'on' : ''}" data-mtype="${k}">${k}</button>`).join('')}</div></div>`;
    if (S.mState === 'loading') return head + '<div class="supd">加载中…</div>';
    if (S.mState === 'error') return head + `<div class="supd"><span class="fail">${icon('x-circle')}加载失败 · 网络不可用</span><button class="btn sm text" data-mretry>重试</button></div>`;
    if (!rows.length) return head + '<div class="supd">无匹配插件</div>';
    return head + `<div class="mlist">${rows.map(m => `<div class="mrow zone" data-detail="${m.id}"><div class="srow plugin-row l1"><span class="lbl"><span class="nm">${esc(m.name)}</span><span class="meta">${esc(m.author)}${m.incompatible ? '' : ' · ' + m.ver}</span></span>
      <span class="type">${m.type}</span><span class="mact">${marketAction(m)}</span></div>${m.desc ? `<div class="mdesc">${esc(m.desc)}</div>` : ''}</div>`).join('')}</div>`;
  }

  function marketDetail() {
    const m = market.find(x => x.id === S.mDetail), p = installedOf(m.id), st = marketState(m);
    const kv = (k, v) => `<div class="srow"><span class="lbl">${k}</span><span class="val">${v}</span></div>`;
    return `<button class="btn sm text back" data-mback>${icon('angle-right', 'flip')}插件市场</button>
      <div class="top dtop"><h1>${esc(m.name)}</h1>${marketAction(m, true)}</div>
      <div class="dmeta"><span class="grow">${esc(m.author)} · ${m.official ? '官方' : '社区'} · ${m.type}</span>${p && p.local ? '<button class="btn sm text">卸载</button>' : ''}</div>
      ${m.desc ? `<p class="desc">${esc(m.desc)}</p>` : ''}
      <div class="sgroup"><h2>版本</h2>${kv('最新版本', st === 'incompatible' ? '不兼容' : m.ver)}${p ? kv('已安装', p.ver) : ''}${kv('更新时间', m.updated)}${kv('最低 Saffron 版本', m.min)}</div>
      <div class="sgroup"><h2>信息</h2>${kv('插件 id', m.id)}${kv('仓库', `<a class="link" href="#" onclick="return false">${m.repo}</a>`)}</div>
      ${README[m.id] ? `<div class="sgroup"><h2>README</h2>${S.readme === 'error'
        ? `<div class="supd rfail"><span class="fail">${icon('x-circle')}加载失败 · 网络不可用</span><button class="btn sm text" data-rretry>重试</button></div>`
        : S.readme === 'loading' ? '<div class="supd rfail">加载中…</div>' : `<div class="readme">${README[m.id]}</div>`}</div>` : ''}`;
  }

  function riskLine() {
    return `<div class="risk">${icon('alert-circle')}该插件未经 Saffron 审核，安装后可读取文章并访问网络</div>`;
  }

  function dialogRisk(m) {
    showLayer(`<div class="dialog" role="dialog"><h2>安装社区插件</h2>${riskLine()}
      <div class="dname">${esc(m.name)}</div>
      <div class="field"><label>作者</label><span class="v">${esc(m.author)}</span></div>
      <div class="field"><label>仓库</label><span class="v">${esc(m.repo)}</span></div>
      <div class="foot"><button class="btn" data-x>取消</button><button class="btn primary" data-ok>安装</button></div></div>`);
    const d = $('.dialog', layer);
    $('[data-x]', d).onclick = hideLayer;
    $('[data-ok]', d).onclick = () => { hideLayer(); marketInstall(m.id); };
  }

  function marketInstall(id) {
    const m = market.find(x => x.id === id), p = installedOf(id);
    m.busy = true;
    renderSettings();
    setTimeout(() => {
      m.busy = false;
      if (p) Object.assign(p, { ver: p.update, update: null });
      else pluginList.push({ id, name: m.name, type: m.type, on: true, local: true, origin: m.official ? '官方' : '社区', ver: m.ver });
      pluginsChanged();
    }, 900);
  }

  // Disabling a plugin removes all of its UI at once (PL-3).
  function pluginsChanged() {
    if (S.theme !== 'system' && !enabled(S.theme === 'dark' ? '深色主题' : '浅色主题')) { S.theme = 'system'; setTheme(); }
    refreshPublish();
    apply();
    if (S.settings) renderSettings();
  }

  function applyThemeValue(value) {
    if (!reducedMotion()) root.classList.add('theme-switching');
    root.dataset.theme = value;
    setTimeout(() => root.classList.remove('theme-switching'), 320);
  }

  function setTheme() {
    applyThemeValue(S.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : S.theme);
    if (pubWin && !pubWin.closed) pubWin.postMessage({ saffron: 'theme', theme: root.dataset.theme }, '*');
  }

  // ---------------------------------------------------------------- layer: palette and dialogs

  const layer = $('#layer');
  let layerLocked = false, layerSerial = 0;

  function showLayer(html, { locked = false } = {}) {
    layerSerial++;
    layer.innerHTML = html;
    layer.classList.remove('closing');
    layer.classList.add('show');
    layerLocked = locked;
    hydrate(layer);
  }

  function hideLayer() {
    const serial = ++layerSerial;
    layerLocked = false;
    if (reducedMotion()) { layer.classList.remove('show'); layer.innerHTML = ''; return; }
    layer.classList.add('closing');
    setTimeout(() => {
      if (serial !== layerSerial) return;
      layer.classList.remove('show', 'closing');
      layer.innerHTML = '';
    }, 150);
  }

  layer.addEventListener('mousedown', e => { if (e.target === layer && !layerLocked) hideLayer(); });

  const commands = [
    ['发布当前卡片', '便捷发布', ''],
    ['打开文章库', '核心', '⌘O'],
    ['快速打开文章', '核心', '⌘P'],
    ['新建文章', '核心', '⌘N'],
    ['新建文件夹', '核心', ''],
    ['重命名', '核心', 'F2'],
    ['删除', '核心', ''],
    ['开关文章列表', '核心', '⌘⇧E'],
    ['开关发布历史面板', '核心', ''],
    ['开关便捷发布面板', '便捷发布', ''],
    ['进入 / 退出专注模式', '核心', '⌘⇧F'],
    ['打开设置', '核心', '⌘,'],
    ['打开已安装插件', '核心', ''],
    ['打开插件市场', '核心', ''],
    ['检查插件更新', '核心', ''],
    ['从 URL 安装插件', '核心', ''],
    ['切换主题', '核心', ''],
    ['插入图片', '图片', ''],
    ['打开 WordPress 设置', 'WordPress', ''],
  ];
  const recent = ['发布当前卡片', '切换主题'];
  const articles = [['春天的第一篇', '随笔/春天的第一篇.md'], ['春天来了', '草稿/spring.md'], ['夏日随想', '随笔/夏日随想.md'], ['旅行札记', '旅行札记.md'], ['用应用密码发布到 WordPress', '技术/wp-app-password.md']];

  function fuzzy(text, q) {
    if (!q) return esc(text);
    let i = 0, out = '';
    for (const ch of text) {
      if (i < q.length && ch.toLowerCase() === q[i].toLowerCase()) { out += `<mark>${esc(ch)}</mark>`; i++; } else out += esc(ch);
    }
    return i === q.length ? out : null;
  }

  // Matches the name first, then the second column (command source or file path).
  function match(name, second, q) {
    const n = fuzzy(name, q);
    if (n !== null) return { html: n, sub: esc(second) };
    const s = fuzzy(second, q);
    return s === null ? { html: null } : { html: esc(name), sub: s };
  }

  let pal = { items: [], sel: 0 };

  function palette(initial = '') {
    showLayer(`<div class="palette" role="dialog"><div class="q">${icon('search')}<input id="pq" autocomplete="off" spellcheck="false" placeholder="搜索文章"></div><ul id="pl"></ul></div>`);
    const q = $('#pq');
    q.value = initial;
    q.addEventListener('input', () => { pal.sel = 0; renderPalette(); });
    q.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pal.sel = (pal.sel + (e.key === 'ArrowDown' ? 1 : -1) + pal.items.length) % pal.items.length; renderPalette(); }
      if (e.key === 'Enter' && pal.items[pal.sel]) { e.preventDefault(); pal.items[pal.sel].run(); }
    });
    $('#pl').addEventListener('mousemove', e => { const li = e.target.closest('li'); if (li && +li.dataset.i !== pal.sel) { pal.sel = +li.dataset.i; renderPalette(); } });
    $('#pl').addEventListener('click', e => { const li = e.target.closest('li'); if (li) pal.items[+li.dataset.i].run(); });
    pal.sel = 0;
    renderPalette();
    q.focus();
  }

  function renderPalette() {
    const raw = $('#pq').value;
    const isCmd = raw.startsWith('>');
    const q = raw.replace(/^>\s*/, '');
    $('#pq').placeholder = isCmd ? '' : '搜索文章';
    let items;
    if (isCmd) {
      const ordered = [...commands].sort((a, b) => (recent.includes(b[0]) - recent.includes(a[0])) || (recent.indexOf(a[0]) - recent.indexOf(b[0])));
      items = ordered.map(c => ({ ...match(c[0], c[1], q), c, recent: recent.includes(c[0]), run: () => { hideLayer(); run(c[0]); } })).filter(x => x.html !== null);
    } else {
      items = articles.map(a => {
        const dir = a[1].slice(0, a[1].lastIndexOf('/') + 1), m = match(a[0], a[1].slice(dir.length), q);
        return { ...m, sub: esc(dir) + (m.sub || ''), a, run: () => hideLayer() };
      }).filter(x => x.html !== null);
    }
    pal.items = items;
    const firstOther = items.findIndex(x => !x.recent);
    $('#pl').innerHTML = items.map((x, i) => `<li data-i="${i}" class="${i === pal.sel ? 'sel' : ''}${isCmd && i === firstOther && i > 0 ? ' gap' : ''}">
      <span class="n">${x.html}</span><span class="p">${x.sub}</span>${x.c ? `<span class="key">${x.c[2]}</span>` : ''}</li>`).join('');
  }

  function dialogAddCard(step = 1, pick = accounts[0]) {
    const body = step === 1
      ? `<h2>选择平台</h2><ul class="list pick"><li data-pick="wp" class="sel"><span class="grow">WordPress</span>${icon('angle-right')}</li><li data-pick="copy"><span class="grow">url 发布</span></li></ul>
        <div class="foot"><button class="btn" data-x>取消</button></div>`
      : step === 3 ? `<h2>设置 url 发布</h2>
        <div class="field"><label for="furl">网页 URL</label><input class="input" id="furl" placeholder="https://example.com/editor"></div>
        <div class="foot"><button class="btn" data-x>取消</button><button class="btn primary" data-ok-copy>添加</button></div>`
      : `<h2>选择账号</h2><ul class="list pick">${accounts.map(a => `<li data-acct="${esc(a)}"${a === pick ? ' class="sel"' : ''}><span class="grow">${esc(a)}</span>${a === pick ? icon('check') : ''}</li>`).join('')}
        <li data-new>${icon('plus')}<span class="grow">添加新账号</span></li></ul>
        <div class="foot"><button class="btn text left" data-prev>上一步</button><button class="btn" data-x>取消</button><button class="btn primary" data-ok>添加</button></div>`;
    showLayer(`<div class="dialog" role="dialog" style="width:420px">${body}</div>`);
    const d = $('.dialog', layer);
    d.addEventListener('click', e => {
      const t = e.target;
      if (t.closest('[data-x]')) return hideLayer();
      if (t.closest('[data-prev]')) return dialogAddCard(1);
      if (t.closest('[data-new]')) return dialogAccount({ from: 'card' });
      if (t.closest('[data-ok-copy]')) {
        const url = $('#furl', d).value.trim();
        const short = url.replace(/^https?:\/\//, '') || 'example.com/editor';
        cards.push({ id: Date.now(), platform: 'url 发布', acct: short, copy: true, state: 'idle' });
        refreshPublish();
        return hideLayer();
      }
      const pick = t.closest('[data-pick]');
      if (pick) {
        if (pick.dataset.pick === 'copy') return dialogAddCard(3);
        return dialogAddCard(2);
      }
      const ac = t.closest('[data-acct]');
      if (ac) { $$('[data-acct]', d).forEach(li => { li.classList.toggle('sel', li === ac); const ic = li.querySelector('.ico'); if (ic) ic.remove(); }); ac.insertAdjacentHTML('beforeend', icon('check')); }
      if (t.closest('[data-ok]')) {
        cards.push({ id: Date.now(), platform: 'WordPress', acct: $('[data-acct].sel', d).dataset.acct, mode: 'public', state: 'idle' });
        refreshPublish();
        hideLayer();
      }
    });
  }

  // The sample password is rejected (D5); any other password is accepted and
  // the new account is selected in the account step (D4-2) or listed in E3.
  const BAD_PASSWORD = 'abcd efgh ijkl mnop';
  function dialogAccount({ error = false, from = 'card', vals = ['https://new.blog', 'baba', BAD_PASSWORD] } = {}) {
    showLayer(`<div class="dialog" role="dialog"><h2>添加 WordPress 账号</h2>
      <div class="field"><label for="f1">站点地址</label><input class="input" id="f1" value="${esc(vals[0])}"></div>
      <div class="field"><label for="f2">用户名</label><input class="input" id="f2" value="${esc(vals[1])}"></div>
      <div class="field"><label for="f3">应用密码</label><input class="input" id="f3" type="password" value="${esc(vals[2])}"></div>
      ${error ? `<div class="error">${icon('x-circle')}401 应用密码无效</div>` : ''}
      <div class="foot"><button class="btn" data-x>取消</button><button class="btn primary" data-ok>校验并保存</button></div></div>`);
    const d = $('.dialog', layer);
    $('[data-x]', d).onclick = hideLayer;
    $('[data-ok]', d).onclick = e => {
      const v = ['#f1', '#f2', '#f3'].map(s => $(s, d).value);
      e.currentTarget.textContent = '校验中…';
      e.currentTarget.disabled = true;
      setTimeout(() => {
        if (v[2].trim() === BAD_PASSWORD) return dialogAccount({ error: true, from, vals: v });
        const host = v[0].replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'new.blog';
        if (!accounts.includes(host)) accounts.push(host);
        if (from === 'settings') { hideLayer(); return renderSettings(); }
        dialogAddCard(2, host);
      }, 900);
    };
  }

  function dialogUrl({ step = 1, error = false, url = 'https://github.com/someone/saffron-juejin' } = {}) {
    if (step === 1) {
      showLayer(`<div class="dialog" role="dialog"><h2>从 URL 安装插件</h2>
        <input class="input" id="u1" value="${esc(url)}" aria-label="插件地址" spellcheck="false">
        ${error ? `<div class="error flush">${icon('x-circle')}无法获取 · 不是 https 地址</div>` : ''}
        <div class="foot"><button class="btn" data-x>取消</button><button class="btn primary" data-ok>获取</button></div></div>`);
      const d = $('.dialog', layer), input = $('#u1', d);
      input.focus();
      const go = () => {
        const v = input.value.trim();
        const btn = $('[data-ok]', d);
        btn.textContent = '获取中…';
        btn.disabled = true;
        setTimeout(() => dialogUrl(v.startsWith('https://') ? { step: 2, url: v } : { error: true, url: v }), 700);
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      $('[data-ok]', d).onclick = go;
      $('[data-x]', d).onclick = hideLayer;
      return;
    }
    const p = installedOf('community.juejin');
    const host = url.replace(/^https:\/\//, '');
    showLayer(`<div class="dialog" role="dialog"><h2>从 URL 安装插件</h2>${riskLine()}
      <div class="dname">掘金</div>
      <div class="field"><label>插件 id</label><span class="v">community.juejin</span></div>
      <div class="field"><label>版本</label><span class="v">${p ? p.ver + ' → ' : ''}0.5.0</span></div>
      <div class="field"><label>作者</label><span class="v">someone</span></div>
      <div class="field"><label>地址</label><span class="v">${esc(host)}</span></div>
      <div class="foot"><button class="btn" data-x>取消</button><button class="btn primary" data-ok>安装</button></div></div>`);
    const d = $('.dialog', layer);
    $('[data-x]', d).onclick = hideLayer;
    $('[data-ok]', d).onclick = e => {
      e.currentTarget.textContent = '安装中…';
      e.currentTarget.disabled = true;
      setTimeout(() => {
        Object.assign(p, { ver: '0.5.0', update: null, origin: 'URL', pin: true });
        hideLayer();
        openSettings('plugins');
        pluginsChanged();
      }, 800);
    };
  }

  function toast() {
    const t = document.createElement('div');
    t.className = 'toast zone';
    t.innerHTML = `<div class="t">${icon('x-circle')}插件「WordPress」出错</div>
      <pre>TypeError: Cannot read properties of undefined (reading 'id')<span class="more">
    at publish (wordpress/main.js:42:17)
    at async Card.run (quick-publish/card.js:88:5)
    at async PluginHost.call (core/plugins.js:131:12)</span></pre>
      <div class="acts"><button class="btn sm text" data-more>详情</button><button class="btn sm text" data-off>停用插件</button></div>
      <button class="ibtn x" data-icon="x" aria-label="关闭"></button>`;
    hydrate(t);
    $('.x', t).onclick = () => t.remove();
    $('[data-more]', t).onclick = e => { const open = t.classList.toggle('open'); e.currentTarget.textContent = open ? '收起' : '详情'; };
    $('[data-off]', t).onclick = () => { pluginList.find(p => p.name === 'WordPress').on = false; t.remove(); pluginsChanged(); };
    $('#toasts').append(t);
  }

  // ---------------------------------------------------------------- commands

  function setFocus(on) {
    if (on === S.focus) return;
    S.focus = on;
    apply();
  }

  function run(name) {
    const map = {
      '发布当前卡片': () => { const c = cards.find(x => enabled(x.platform)); if (c) publishCard(c.id); },
      '打开文章库': () => { S.library = true; S.article = true; S.files = true; renderAll(); },
      '快速打开文章': () => palette(''),
      '新建文章': () => {
        if (!S.library) return;
        let i = 2;
        while (findNode('未命名 ' + i)) i++;
        const name = '未命名 ' + i, folder = findNode('随笔');
        selectFile(null);
        folder.kids.push({ name, sel: true });
        folder.open = true;
        Object.assign(S, { article: true, newDoc: name, words: 0, save: 'saved' });
        renderAll();
        $('#writing .title').focus();
      },
      '开关文章列表': () => toggle('files'),
      '开关发布历史面板': () => toggle('history'),
      '开关便捷发布面板': () => toggle('publish'),
      '进入 / 退出专注模式': () => setFocus(!S.focus),
      '打开设置': () => openSettings('general'),
      '打开已安装插件': () => openSettings('plugins'),
      '打开插件市场': () => openSettings('market'),
      '检查插件更新': () => { openSettings('plugins'); checkUpdates(); },
      '从 URL 安装插件': () => dialogUrl(),
      '打开 WordPress 设置': () => openSettings('wordpress'),
      '切换主题': () => { S.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; setTheme(); if (S.settings) renderSettings(); },
    };
    (map[name] || (() => {}))();
  }

  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') {
      if (closeMenus()) return;
      if (layer.classList.contains('show')) { if (!layerLocked) hideLayer(); return; }
      if (S.focus) return setFocus(false);
      if (S.settings) return closeSettings();
    }
    if (!mod) return;
    const hit = (cond, fn) => { if (cond) { e.preventDefault(); fn(); } };
    hit(e.shiftKey && k === 'p', () => palette('>'));
    hit(!e.shiftKey && k === 'p', () => palette(''));
    hit(e.shiftKey && k === 'e', () => toggle('files'));
    hit(e.shiftKey && k === 'f', () => setFocus(!S.focus));
    hit(k === ',', () => openSettings('general'));
    hit(!e.shiftKey && k === 'o', () => run('打开文章库'));
    hit(!e.shiftKey && k === 'n', () => run('新建文章'));
  });

  // ---------------------------------------------------------------- tooltips

  const tip = $('#tip');
  let tipTimer;
  document.addEventListener('pointerover', e => {
    const el = e.target.closest('[data-tip]');
    clearTimeout(tipTimer);
    tip.classList.remove('show');
    if (!el || menus.length) return;
    tipTimer = setTimeout(() => {
      tip.innerHTML = esc(el.dataset.tip) + (el.dataset.key ? `<kbd>${el.dataset.key}</kbd>` : '');
      const r = el.getBoundingClientRect();
      const side = el.closest('.activity');
      tip.style.left = (side ? r.right + 12 : r.left + r.width / 2 - tip.offsetWidth / 2) + 'px';
      tip.style.top = (side ? r.top + r.height / 2 - tip.offsetHeight / 2 : r.bottom + 9) + 'px';
      tip.classList.add('show');
    }, 450);
  });

  // ---------------------------------------------------------------- intent: scroll near, start operating

  let pointer = { x: -1, y: -1 };
  document.addEventListener('pointermove', e => { pointer = { x: e.clientX, y: e.clientY }; }, true);

  document.addEventListener('scroll', e => {
    const box = e.target;
    if (!(box instanceof Element)) return;
    $$('.zone', box).forEach(z => {
      const r = z.getBoundingClientRect();
      const near = pointer.y >= r.top - 48 && pointer.y <= r.bottom + 48 && pointer.x >= r.left - 48 && pointer.x <= r.right + 48;
      z.classList.toggle('near', near);
      clearTimeout(z._near);
      if (near) z._near = setTimeout(() => z.classList.remove('near'), 1200);
    });
  }, true);

  document.addEventListener('pointerdown', e => {
    const z = e.target.closest('.zone');
    $$('.zone.active').forEach(x => x !== z && x.classList.remove('active'));
    if (z) z.classList.add('active');
  });

  // ---------------------------------------------------------------- splitters

  $$('.split').forEach(sp => sp.addEventListener('pointerdown', e => {
    const target = sp.dataset.split === 'files' ? $('#files') : $('#plugins');
    const start = e.clientX, w0 = target.offsetWidth, dir = sp.dataset.split === 'files' ? 1 : -1;
    sp.classList.add('drag');
    sp.setPointerCapture(e.pointerId);
    const move = ev => { const width = Math.max(220, Math.min(480, w0 + dir * (ev.clientX - start))) + 'px'; target.style.width = width; if (sp.dataset.split === 'files') $('#snav').style.width = width; };
    sp.addEventListener('pointermove', move);
    sp.addEventListener('pointerup', () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); }, { once: true });
  }));

  // ---------------------------------------------------------------- drag to reorder
  //
  // Sidebar plugin icons, plugin panels (by title row) and publish cards.
  // A press becomes a drag after 5px; the click that ends a drag is dropped.

  let dropClick = false;
  addEventListener('click', e => { if (dropClick) { e.stopPropagation(); e.preventDefault(); } }, true);

  function sortable(root, itemSel, handleSel, done) {
    root.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const handle = e.target.closest(handleSel);
      if (!handle || e.target.closest('input, a, .seg, .ibtn, .btn, .switch')) return;
      const item = handle.closest(itemSel), box = item.parentElement, y0 = e.clientY;
      let dragging = false;
      const move = ev => {
        if (!dragging) {
          if (Math.abs(ev.clientY - y0) < 5) return;
          dragging = true;
          item.classList.add('dragging');
          document.body.classList.add('sorting');
        }
        const sibs = $$(':scope > ' + itemSel, box).filter(x => x !== item && x.offsetParent);
        const next = sibs.find(x => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        if (next) { if (item.nextElementSibling !== next) box.insertBefore(item, next); } else if (sibs.length) sibs[sibs.length - 1].after(item);
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        if (!dragging) return;
        item.classList.remove('dragging');
        document.body.classList.remove('sorting');
        dropClick = true;
        setTimeout(() => { dropClick = false; });
        done();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
  }

  sortable($('#activity'), '.act.plug', '.act.plug', () => {});
  sortable($('#plugins'), '.panel', '.panel .head', apply);
  sortable(document, '.card', '.card', () => {
    const ids = $$('.card').map(x => +x.dataset.card);
    const at = c => { const i = ids.indexOf(c.id); return i < 0 ? Infinity : i; };
    cards.sort((a, b) => at(a) - at(b));
    refreshPublish();
  });

  // ---------------------------------------------------------------- multi-level menus (desktop)
  //
  // Open delay: hovering an item with a submenu opens it after OPEN_DELAY.
  // Close delay: moving to another item closes the open submenu after CLOSE_DELAY.
  // Safe triangle: while a submenu B (opened from item A) is open, the
  // triangle formed by the latest pointer position and B's top and bottom
  // corners on the side facing A is tested on every move; while the pointer
  // stays inside it, B stays open and items crossed on the way are ignored.

  const OPEN_DELAY = 150, CLOSE_DELAY = 300, AIM_STALL = 300;
  const menus = [];
  const aimDebug = params.has('aim');
  let aimSvg = null;

  function openMenu(items, x, y) {
    closeMenus();
    pushMenu(items, x, y, null);
  }

  function pushMenu(items, x, y, parentItem) {
    const el = document.createElement('div');
    el.className = 'menu';
    el.setAttribute('role', 'menu');
    el.innerHTML = items.map((it, i) => it.sep ? '<div class="sep"></div>'
      : `<div class="it" role="menuitem" data-i="${i}"><span class="l">${esc(it.label)}</span>${it.key ? `<span class="key">${it.key}</span>` : ''}${it.sub ? icon('angle-right') : ''}</div>`).join('');
    document.body.append(el);
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x, top = y;
    if (parentItem) {
      const r = parentItem.getBoundingClientRect();
      left = r.right + 6;
      if (left + w > innerWidth - 12) left = r.left - 6 - w;
      top = r.top - 6;
    }
    left = Math.max(12, Math.min(left, innerWidth - w - 12));
    top = Math.max(12, Math.min(top, innerHeight - h - 12));
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    const m = { el, items, parentItem, hot: null, child: null, apex: null, timer: null, stall: null };
    menus.push(m);
    el.addEventListener('click', e => {
      const it = e.target.closest('.it');
      if (!it) return;
      const item = items[+it.dataset.i];
      if (item.sub) return openSub(m, it);
      closeMenus();
      if (item.act) item.act();
    });
    return m;
  }

  function closeMenus(from = 0) {
    if (!menus.length) return false;
    menus.splice(from).forEach(m => { clearTimeout(m.timer); clearTimeout(m.stall); m.el.remove(); });
    if (menus.length) { const last = menus[menus.length - 1]; last.child = null; $$('.it.open', last.el).forEach(x => x.classList.remove('open')); }
    drawAim(null);
    return true;
  }

  function openSub(m, itemEl) {
    const level = menus.indexOf(m);
    if (m.child && m.child.parentItem === itemEl) return;
    closeMenus(level + 1);
    const item = m.items[+itemEl.dataset.i];
    if (!item.sub) return;
    itemEl.classList.add('open');
    m.apex = { ...pointer };
    m.child = pushMenu(item.sub, 0, 0, itemEl);
  }

  function setHot(m, itemEl) {
    if (m.hot === itemEl) return;
    $$('.it.hot', m.el).forEach(x => x.classList.remove('hot'));
    m.hot = itemEl;
    if (itemEl) itemEl.classList.add('hot');
  }

  function inTriangle(p, a, b, c) {
    const s = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
    const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  }

  function triangle(m, apex) {
    const r = m.child.el.getBoundingClientRect();
    const x = r.left >= m.el.getBoundingClientRect().right - 1 ? r.left : r.right;
    return [apex, { x, y: r.top }, { x, y: r.bottom }];
  }

  function drawAim(tri) {
    if (!aimDebug) return;
    if (!aimSvg) {
      aimSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      aimSvg.setAttribute('class', 'aim');
      aimSvg.innerHTML = '<polygon/>';
      document.body.append(aimSvg);
    }
    aimSvg.firstChild.setAttribute('points', tri ? tri.map(p => `${p.x},${p.y}`).join(' ') : '');
  }

  // Switches menu m to the hovered item: close the open submenu (after the
  // close delay) and open the hovered item's submenu (after the open delay).
  function scheduleSwitch(m, itemEl) {
    clearTimeout(m.timer);
    const item = itemEl && m.items[+itemEl.dataset.i];
    const delay = m.child ? CLOSE_DELAY : OPEN_DELAY;
    if (!m.child && !(item && item.sub)) return;
    m.timer = setTimeout(() => {
      if (m.hot !== itemEl) return;
      if (m.child && m.child.parentItem !== itemEl) closeMenus(menus.indexOf(m) + 1);
      if (item && item.sub) openSub(m, itemEl);
    }, delay);
  }

  document.addEventListener('pointermove', e => {
    if (!menus.length) return;
    const p = { x: e.clientX, y: e.clientY };
    const hit = document.elementFromPoint(p.x, p.y);
    const level = menus.findIndex(m => m.el.contains(hit));
    if (level < 0) return;
    const m = menus[level];
    const itemEl = hit.closest('.it');
    // Pointer reached a deeper menu: keep its ancestors open.
    menus.slice(0, level).forEach(a => { clearTimeout(a.timer); clearTimeout(a.stall); if (a.child) setHot(a, a.child.parentItem); });
    if (m.child) {
      if (itemEl === m.child.parentItem) {
        clearTimeout(m.timer); clearTimeout(m.stall);
        m.apex = p;
        setHot(m, itemEl);
        drawAim(null);
        return;
      }
      const tri = triangle(m, m.apex || p);
      if (m.apex && inTriangle(p, ...tri)) {
        drawAim(tri);
        m.apex = p;
        clearTimeout(m.stall);
        m.stall = setTimeout(() => { m.apex = null; setHot(m, itemEl); scheduleSwitch(m, itemEl); drawAim(null); }, AIM_STALL);
        return;
      }
      drawAim(null);
      m.apex = null;
    }
    clearTimeout(m.stall);
    if (itemEl !== m.hot) { setHot(m, itemEl); scheduleSwitch(m, itemEl); }
  });

  document.addEventListener('pointerdown', e => {
    if (menus.length && !menus.some(m => m.el.contains(e.target))) closeMenus();
  }, true);

  // ---------------------------------------------------------------- screens

  function renderAll() {
    if (!win.isConnected) return renderPublish();
    renderTree();
    renderWriting();
    renderHistory();
    renderPublish();
    renderStatus();
    apply();
  }

  const ctxOn = name => {
    const r = $(`[data-file="${name}"]`).getBoundingClientRect();
    openMenu(fileMenu(), r.left + 120, r.top + r.height / 2);
    return menus[0];
  };

  const screens = {
    A1() {},
    A2() { Object.assign(S, { files: false, history: false, publish: false }); },
    A3() { S.focus = true; },
    A4() { Object.assign(S, { library: false, files: false, history: false, publish: false }); },
    'A4-2'() { Object.assign(S, { article: false, history: false, publish: false }); findNode('春天的第一篇').sel = false; },
    B1() {},
    B2() { findNode('草稿').open = true; return () => { const m = ctxOn('春天的第一篇'); const it = $('.it', m.el); setHot(m, it); openSub(m, it); setHot(m.child, $('.it', m.child.el)); }; },
    B3() { Object.assign(S, { files: false, history: false, publish: false, tableFocus: true }); return () => { $('#writing').scrollTop = $('#table').offsetTop - 120; $('pre.zone').classList.add('pin'); }; },
    B4() { S.save = 'failed'; },
    'B4-2'() { S.save = 'saving'; },
    'B4-3'() { S.save = 'paused'; },
    C1() { S.publish = false; },
    'C1-EMPTY'() { S.publish = false; },
    C2() { S.history = false; cards = allCards.map(c => ({ ...c })); return () => $('.card').classList.add('pin'); },
    C3() { cards = allCards.map(c => ({ ...c })); return detach; },
    D1() { return () => palette('>发布'); },
    D2() { return () => palette('春天'); },
    D4() { return () => dialogAddCard(1); },
    'D4-2'() { return () => dialogAddCard(2); },
    'D4-3'() { return () => dialogAddCard(3); },
    D5() { return () => dialogAccount({ error: true, vals: ['https://baba.blog', 'baba', BAD_PASSWORD] }); },
    D6() { Object.assign(S, { conflict: true, save: 'paused' }); },
    D7() { return toast; },
    E1() { S.settings = 'general'; },
    E2() { S.settings = 'plugins'; return () => $$('.plugin-row').find(r => r.textContent.includes('掘金')).classList.add('pin'); },
    'E2-ERR'() { S.settings = 'plugins'; S.upd = 'error'; },
    E4() { S.settings = 'market'; },
    'E4-2'() { S.settings = 'market'; S.mTab = 'community'; },
    'E4-ERR'() { S.settings = 'market'; S.mState = 'error'; },
    E5() { S.settings = 'market'; S.mDetail = 'saffron.ghost'; },
    'E5-2'() { S.settings = 'market'; S.mDetail = 'saffron.wordpress'; },
    'E5-ERR'() { S.settings = 'market'; S.mDetail = 'saffron.ghost'; S.readme = 'error'; },
    D9() { S.settings = 'market'; S.mTab = 'community'; return () => dialogRisk(market.find(m => m.id === 'community.yuque')); },
    D8() { S.settings = 'plugins'; return () => dialogUrl({ error: true, url: 'http://example.com/juejin.zip' }); },
    'D8-2'() { S.settings = 'plugins'; return () => dialogUrl({ step: 2 }); },
    E3() { S.settings = 'wordpress'; },
  };

  function detach() {
    win.remove();
    document.body.insertAdjacentHTML('afterbegin', `<div class="detached"><header class="topbar"><div class="lights"><i></i><i></i><i></i></div><div class="crumb">便捷发布</div><div></div></header>
      <section class="panel"><div class="scroll" id="publish"></div><button class="btn text" style="align-self:flex-start;margin:24px 0 0" data-back-dock>回到插件区</button></section></div>`);
    renderPublish();
    const main = params.get('from') === 'main' && window.opener;
    if (main) main.postMessage({ saffron: 'hello' }, '*');
    let docked = false;
    $('[data-back-dock]').onclick = () => {
      if (!main) { location.href = '?s=A1' + themeQ; return; }
      docked = true;
      main.postMessage({ saffron: 'dock', cards }, '*');
      window.close();
    };
    addEventListener('pagehide', () => { if (main && !docked) main.postMessage({ saffron: 'closed', cards }, '*'); });
  }

  const setup = (screens[screen] || screens.A1)();
  if (S.settings) renderSettings();
  renderAll();
  hydrate();

  document.fonts.ready.then(() => {
    if (setup) setup();
    if (params.get('test') === 'menu') selfTestMenu();
  });

  // ---------------------------------------------------------------- menu self-test (?test=menu)

  function selfTestMenu() {
    const out = [];
    const move = (x, y) => document.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const center = el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, r }; };
    (async () => {
      const m = ctxOn('春天的第一篇');
      const [newItem, renameItem, deleteItem] = $$('.it', m.el);
      const a = center(newItem);
      move(a.x, a.y);
      await wait(60);
      out.push('open-delay:' + (m.child ? 'FAIL(opened too early)' : 'ok'));
      await wait(OPEN_DELAY + 60);
      out.push('opened:' + (m.child ? 'ok' : 'FAIL'));
      // Diagonal path from A to the last item of B, crossing 重命名.
      const last = center($$('.it', m.child.el).pop());
      const target = { x: last.r.left + 30, y: last.y + 6 };
      const start = { x: a.r.left + 30, y: a.y + 10 };
      move(start.x, start.y);
      await wait(16);
      let crossed = false;
      // Slow enough that crossing 重命名 takes longer than the close delay.
      for (let i = 0; i <= 30; i++) {
        const x = start.x + (target.x - start.x) * i / 30, y = start.y + (target.y - start.y) * i / 30;
        move(x, y);
        if (document.elementFromPoint(x, y)?.closest('.it') === renameItem) crossed = true;
        await wait(24);
      }
      await wait(CLOSE_DELAY + 60);
      out.push('crossed-other-item:' + (crossed ? 'yes' : 'no'));
      out.push('kept-open-in-triangle:' + (m.child && m.child.parentItem === newItem ? 'ok' : 'FAIL'));
      out.push('hot-in-sub:' + ($('.it.hot', m.child?.el || document.createElement('div'))?.textContent.trim() || 'none'));
      // Back to A, then straight down to 删除: outside the triangle.
      move(a.x, a.y); await wait(30);
      const d = center(deleteItem);
      move(a.x - 60, a.y + 8); await wait(16);
      move(d.x - 60, d.y); await wait(60);
      out.push('close-delay:' + (m.child ? 'ok' : 'FAIL(closed too early)'));
      await wait(CLOSE_DELAY + 60);
      out.push('closed-after-leave:' + (m.child ? 'FAIL' : 'ok'));
      // Stall inside the triangle: switching resumes after AIM_STALL.
      move(a.x, a.y); await wait(OPEN_DELAY + CLOSE_DELAY + 80);
      const r = center(renameItem);
      move(a.r.right - 8, r.y - 4); await wait(AIM_STALL + CLOSE_DELAY + 80);
      out.push('stall-switch:' + (m.child ? 'FAIL' : 'ok'));
      closeMenus();
      document.body.dataset.test = out.join(' ');
      document.title = 'TEST ' + out.join(' ');
    })();
  }
})();
