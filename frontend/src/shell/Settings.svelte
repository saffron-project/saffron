<script lang="ts">
import { parse, toHtml } from '@saffron/markdown';
import { tick } from 'svelte';
import type { SettingDecl } from '@saffron/plugin-api';
import { backend, normalizeError, type MarketCatalog, type MarketEntry, type ProxyConfig, type UpdateSource, type UpdateStatus } from '../bridge';
import * as commands from '../commands';
import { errorText, formatDateTime, t } from '../i18n';
import Choice from '../ui-kit/Choice.svelte';
import Icon from '../ui-kit/Icon.svelte';
import { openMenu } from '../ui-kit/menu';
import ViewRenderer from '../ui-kit/ViewRenderer.svelte';
import {
  marketDetailTitle,
  openInstalledPlugin,
  openSettingsPage,
  openUrlInstall,
  checkForUpdates,
  downloadAndInstallUpdate,
  restartForUpdate,
  registry,
  report,
  setSetting,
  settingsPages,
  state as shellState,
  views,
} from './index';

type MarketGroup = 'official' | 'community';
type MarketType = 'all' | MarketEntry['type'];

let search = $state('');
let values = $state<Record<string, unknown>>({});
let catalog = $state<MarketCatalog | null>(null);
let marketError = $state('');
let marketLoading = $state(false);
let marketRequested = false;
let group = $state<MarketGroup>('official');
let typeFilter = $state<MarketType>('all');
let marketSearch = $state('');
let detailId = $state('');
let busy = $state<Record<string, 'install' | 'update'>>({});
let actionErrors = $state<Record<string, string>>({});
let checkError = $state('');
let checking = $state(false);
let checkState = $state<'idle' | 'checking' | 'current' | 'failed'>('idle');
let updatingAll = $state(false);
let readmeHtml = $state('');
let readmeError = $state('');
let readmeLoading = $state(false);
let readmeRequest = 0;
let marketScroll = 0;
let spage = $state<HTMLDivElement>();
let proxyDraft = $state<ProxyConfig | null>(null);
let updateSourceDraft = $state<UpdateSource | null>(null);
let updateSourceWriteSerial = 0;
let updateSourceWrites: Promise<boolean> = Promise.resolve(true);

const page = $derived(
  $settingsPages.find((p) => p.pluginId === $shellState.settingsPage),
);
const normalizeProxy = (value: unknown): ProxyConfig => {
  const raw =
    value && typeof value === 'object'
      ? (value as Partial<ProxyConfig>)
      : {};
  return {
    mode:
      raw.mode === 'direct' || raw.mode === 'custom' ? raw.mode : 'inherit',
    url: typeof raw.url === 'string' ? raw.url : '',
    noProxy: typeof raw.noProxy === 'string' ? raw.noProxy : '',
  };
};
const savedProxy = $derived(normalizeProxy($shellState.settings['network.proxy']));
const proxy = $derived(proxyDraft ?? savedProxy);
const normalizeUpdateSource = (value: unknown): UpdateSource => {
  const raw =
    value && typeof value === 'object'
      ? (value as Partial<UpdateSource>)
      : {};
  return {
    channel: raw.channel === 'nightly' ? 'nightly' : 'stable',
    mode: raw.mode === 'custom' ? 'custom' : 'default',
    url: typeof raw.url === 'string' ? raw.url : '',
  };
};
const savedUpdateSource = $derived(
  normalizeUpdateSource($shellState.settings['update.source']),
);
const updateSource = $derived(updateSourceDraft ?? savedUpdateSource);
const themes = $derived(
  $shellState.plugins
    .filter((p) => p.enabled)
    .flatMap((p) =>
      (p.manifest?.contributes?.themes || []).map((x) => ({
        value: p.id + '/' + x.id,
        label: x.name,
      })),
    ),
);
const editors = $derived(
  $shellState.plugins
    .filter((p) => p.enabled && p.manifest?.type === 'editor')
    .map((p) => ({ value: p.id, label: p.manifest!.name })),
);
const plugin = $derived(
  $shellState.plugins.find((p) => p.id === $shellState.settingsPage),
);
const detail = $derived(catalog?.entries.find((e) => e.id === detailId) || null);
const filteredEntries = $derived(
  (catalog?.entries || [])
    .filter((e) => e.official === (group === 'official'))
    .filter((e) => typeFilter === 'all' || e.type === typeFilter)
    .filter((e) => {
      const q = marketSearch.trim().toLowerCase();
      return (
        !q ||
        [e.name, e.author, e.id, e.description].some((x) =>
          x.toLowerCase().includes(q),
        )
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name)),
);

$effect(() => {
  if (page)
    void backend.settings.getAll(page.pluginId).then((v) => (values = v));
});
$effect(() => {
  if ($shellState.settingsPage !== 'plugins') checkState = 'idle';
  if ($shellState.settingsPage !== 'market') {
    detailId = '';
    marketDetailTitle.set('');
    marketRequested = false;
    return;
  }
  if (!marketRequested) {
    marketRequested = true;
    void loadCatalog();
  }
});
$effect(() => {
  if (detailId) loadReadme(detailId);
});
function loadReadme(id: string) {
  const request = ++readmeRequest;
  readmeHtml = '';
  readmeError = '';
  readmeLoading = true;
  void backend.market
    .readme(id)
    .then((markdown) => {
      if (request !== readmeRequest) return;
      readmeHtml = markdown ? toHtml(parse(markdown), { untrusted: true }) : '';
    })
    .catch((e) => {
      if (request !== readmeRequest) return;
      const err = normalizeError(e);
      readmeError = errorText(err.code, { ...err.params, context: 'market' });
    })
    .finally(() => {
      if (request === readmeRequest) readmeLoading = false;
    });
}

const includes = (s: string) =>
  s.toLowerCase().includes(search.toLowerCase());
const typeNames: Record<string, string> = {
  editor: '编辑器',
  theme: '主题',
  feature: '功能',
  publish: '发布',
};
const originNames: Record<string, string> = {
  builtin: '内置',
  folder: '本地文件夹',
  official: '官方',
  community: '社区',
  url: 'URL',
};
const marketReason = (e: unknown) => {
  const err = normalizeError(e);
  return errorText(err.code, { ...err.params, context: 'market' });
};
async function set(key: string, value: unknown, decl?: SettingDecl) {
  try {
    await setSetting(page?.pluginId || 'core', key, value, decl);
    values = { ...values, [key]: value };
    return true;
  } catch (e) {
    report(e);
    return false;
  }
}
function setProxyMode(mode: ProxyConfig['mode']) {
  const next =
    mode === 'custom' ? { ...proxy, mode } : { ...savedProxy, mode };
  if (mode === 'custom' && !next.url?.trim()) {
    proxyDraft = next;
    return;
  }
  proxyDraft = null;
  void set('network.proxy', next);
}
function updateProxyField(field: 'url' | 'noProxy', value: string) {
  const next = { ...proxy, mode: 'custom' as const, [field]: value };
  proxyDraft = next;
  void set('network.proxy', next).then((ok) => {
    if (ok && proxyDraft === next) proxyDraft = null;
  });
}
function recheckAfterUpdateSourceChange() {
  const state = $shellState.update?.state || '';
  if (
    $shellState.update?.supported &&
    !['checking', 'downloading', 'verifying', 'installing', 'ready'].includes(
      state,
    )
  )
    void checkForUpdates();
}
function stageUpdateSourceDraft(next: UpdateSource) {
  updateSourceWriteSerial += 1;
  updateSourceDraft = next;
  return updateSourceWriteSerial;
}
function persistUpdateSource(next: UpdateSource) {
  const serial = stageUpdateSourceDraft(next);
  const write = updateSourceWrites.then(() => set('update.source', next));
  updateSourceWrites = write;
  void write.then((ok) => {
    if (!ok) return;
    if (serial === updateSourceWriteSerial) {
      updateSourceDraft = null;
      recheckAfterUpdateSourceChange();
    }
  });
}
function setUpdateChannel(channel: UpdateSource['channel']) {
  if (updateSource.channel === channel) return;
  const next = { ...updateSource, channel };
  if (next.mode === 'custom' && !next.url?.trim()) {
    stageUpdateSourceDraft(next);
    return;
  }
  persistUpdateSource(next);
}
function setUpdateSourceMode(mode: UpdateSource['mode']) {
  if (updateSource.mode === mode) return;
  const next =
    mode === 'custom' ? { ...updateSource, mode } : { ...savedUpdateSource, mode };
  if (mode === 'custom' && !next.url?.trim()) {
    stageUpdateSourceDraft(next);
    return;
  }
  persistUpdateSource(next);
}
function updateUpdateSourceUrl(value: string) {
  const next = {
    ...updateSource,
    mode: 'custom' as const,
    url: value.trim(),
  };
  persistUpdateSource(next);
}
const updateText = (u: UpdateStatus | null) => {
  if (!u) return '';
  if (!u.supported)
    return t(
      u.reason === 'linux-package'
        ? 'settings.updateUnsupported'
        : 'settings.updateUnsupportedBuild',
    );
  if (u.state === 'checking') return t('settings.checkingUpdate');
  if (u.state === 'up-to-date') return t('settings.upToDate');
  if (u.state === 'available')
    return t('settings.updateAvailable', { version: u.version || '' });
  if (u.state === 'downloading')
    return t('settings.downloadingUpdate', {
      percent: u.progress?.total
        ? Math.min(100, Math.floor((u.progress.written / u.progress.total) * 100))
        : 0,
    });
  if (u.state === 'verifying') return t('settings.verifyingUpdate');
  if (u.state === 'installing') return t('settings.installingUpdate');
  if (u.state === 'ready') return t('settings.updateReady');
  if (u.state === 'error') return t('settings.updateFailed');
  return '';
};
const updateBusy = (u: UpdateStatus | null) =>
  ['checking', 'downloading', 'verifying', 'installing'].includes(u?.state || '');
async function openReleasePage() {
  const tag = updateSource.channel === 'nightly' ? 'nightly' : 'stable';
  try {
    await backend.platform.openExternal(
      `https://github.com/saffron-project/saffron/releases/tag/${tag}`,
    );
  } catch (e) {
    report(e);
  }
}
async function loadCatalog() {
  marketLoading = true;
  marketError = '';
  let cached: MarketCatalog | null = null;
  let failure: unknown = null;
  try {
    cached = await backend.market.catalog(false);
    catalog = cached;
  } catch (e) {
    failure = e;
  }
  try {
    catalog = await backend.market.catalog(true);
  } catch (e) {
    failure ??= e;
  }
  if (catalog?.stale && !catalog.entries.length)
    marketError = errorText('network', { context: 'market' });
  else if (!catalog?.entries.length && failure) marketError = marketReason(failure);
  marketLoading = false;
}
async function checkUpdates() {
  checking = true;
  checkState = 'checking';
  checkError = '';
  try {
    const result = await backend.market.checkUpdates(false);
    checkState = result.updates.length ? 'idle' : 'current';
  } catch (e) {
    checkError = marketReason(e);
    checkState = 'failed';
  } finally {
    checking = false;
  }
}
function confirmCommunity(entry: MarketEntry, run: () => void) {
  registry.dialog(
    {
      title: '安装社区插件',
      view: {
        type: 'stack',
        gap: 10,
        children: [
          { type: 'text', text: t('market.risk') } as never,
          { type: 'text', text: entry.name } as never,
          { type: 'text', text: `作者 ${entry.author}` } as never,
          {
            type: 'text',
            text: `${t('market.repository')} ${entry.repository.replace(/^https:\/\//, '')}`,
          } as never,
        ],
      },
      buttons: [
        { id: 'cancel', label: '取消' },
        { id: 'install', label: t('market.install'), variant: 'primary' },
      ],
      defaultButton: 'cancel',
    },
    {},
    (result) => {
      if (result.button === 'install') run();
    },
    () => {},
  );
}
async function installEntry(entry: MarketEntry) {
  busy = { ...busy, [entry.id]: 'install' };
  actionErrors = { ...actionErrors, [entry.id]: '' };
  try {
    await backend.market.install(entry.id);
    try {
      catalog = await backend.market.catalog(false);
    } catch {}
  } catch (e) {
    actionErrors = { ...actionErrors, [entry.id]: marketReason(e) };
  } finally {
    const next = { ...busy };
    delete next[entry.id];
    busy = next;
  }
}
function installMaybePrompt(entry: MarketEntry) {
  const run = () => void installEntry(entry);
  if (!entry.official && entry.state === 'none') confirmCommunity(entry, run);
  else run();
}
async function updateEntry(entry: MarketEntry) {
  busy = { ...busy, [entry.id]: 'update' };
  actionErrors = { ...actionErrors, [entry.id]: '' };
  try {
    await backend.market.update(entry.id);
    try {
      catalog = await backend.market.catalog(false);
    } catch {}
  } catch (e) {
    actionErrors = { ...actionErrors, [entry.id]: marketReason(e) };
  } finally {
    const next = { ...busy };
    delete next[entry.id];
    busy = next;
  }
}
async function updatePlugin(id: string) {
  const fake = { id } as MarketEntry;
  await updateEntry(fake);
}
async function updateAll() {
  updatingAll = true;
  for (const u of $shellState.updates) await updatePlugin(u.id);
  updatingAll = false;
}
async function uninstallPlugin(id: string) {
  try {
    await backend.plugin.uninstall(id);
    if (catalog) {
      try {
        catalog = await backend.market.catalog(false);
      } catch {}
    }
  } catch (e) {
    report(e);
  }
}
function installMenu(event: MouseEvent) {
  openMenu(
    [
      {
        label: t('settings.install'),
        run: () => {
          void backend.platform
            .pickFolder('安装插件')
            .then(async (p) => {
              if (p) {
                const installedPlugin = await backend.plugin.installFromDir(p);
                openInstalledPlugin(installedPlugin.id);
              }
            })
            .catch(report);
        },
      },
      { label: t('settings.installUrl'), run: () => openUrlInstall() },
    ],
    event.clientX,
    event.clientY,
  );
}
async function backToMarket() {
  detailId = '';
  marketDetailTitle.set('');
  await tick();
  if (spage) spage.scrollTop = marketScroll;
}
async function openDetail(id: string) {
  marketScroll = spage?.scrollTop || 0;
  detailId = id;
  marketDetailTitle.set(catalog?.entries.find((e) => e.id === id)?.name || '');
  await tick();
  if (spage) spage.scrollTop = 0;
}
function readmeClick(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest('a');
  if (!link) return;
  event.preventDefault();
  void backend.platform.openExternal(link.href).catch(report);
}
function navMatch(...names: string[]) {
  return !search || names.some(includes);
}
function versionLine(entry: MarketEntry) {
  const parts = [];
  if (entry.latest) parts.push(`${t('market.latest')} ${entry.latest.version}`);
  else parts.push(t('market.incompatible'));
  if (entry.installed)
    parts.push(`${t('market.installedVersion')} ${entry.installed}`);
  if (entry.latest?.publishedAt)
    parts.push(formatDateTime(entry.latest.publishedAt));
  if (entry.latest?.minAppVersion)
    parts.push(`${t('market.minSaffron')} ${entry.latest.minAppVersion}`);
  return parts.join(' · ');
}
</script>

<section class="settings">
  <nav class="snav" style:width={$shellState.layout.articleList.width + 'px'}>
    <div class="search"><Icon name="search" /><input bind:value={search} placeholder={t('settings.search')} aria-label={t('settings.search')} /></div>
    <div class="grp">
      {#if navMatch(t('settings.general'), '文章库', '主题', '编辑器插件', '显示底栏', '自动检查更新', '网络', '代理', '代理地址', '绕过代理', '更新', '检查更新', '更新通道', '更新源', '更新地址')}
        <button class="row" class:sel={$shellState.settingsPage === 'general'} onclick={() => openSettingsPage()}>{t('settings.general')}</button>
      {/if}
      {#if navMatch(t('settings.plugins'))}
        <button class="row" class:sel={$shellState.settingsPage === 'plugins'} onclick={() => openSettingsPage('plugins')}>{t('settings.plugins')}{#if $shellState.updates.length}<span class="badge">{$shellState.updates.length}</span>{/if}</button>
      {/if}
      {#if navMatch(t('settings.market'))}
        <button class="row" class:sel={$shellState.settingsPage === 'market'} onclick={() => openSettingsPage('market')}>{t('settings.market')}</button>
      {/if}
    </div>
    <div class="grp">
      {#each [...$settingsPages].sort((a, b) => a.name.localeCompare(b.name)) as p}
        {#if navMatch(p.name, ...p.keywords, ...p.decls.map((d) => d.title))}
          <button class="row" class:sel={$shellState.settingsPage === p.pluginId} onclick={() => openSettingsPage(p.pluginId)}>{p.name}</button>
        {/if}
      {/each}
    </div>
  </nav>
  <div class="spage" bind:this={spage}><div class="inner">
    {#if $shellState.settingsPage === 'market' && detail}
      <button class="btn text sm back" onclick={() => void backToMarket()}>{t('settings.market')}</button>
    {:else}
      <div class="top">
        <h1>{$shellState.settingsPage === 'general' ? t('settings.general') : $shellState.settingsPage === 'plugins' ? t('settings.plugins') : $shellState.settingsPage === 'market' ? t('settings.market') : plugin?.manifest?.name || page?.name}</h1>
        {#if $shellState.settingsPage === 'plugins'}
          <button class="btn text" onclick={() => void checkUpdates()} disabled={checking}>{checking ? '检查更新中…' : t('settings.checkUpdates')}</button>
          <button class="btn text" onclick={installMenu}>{t('market.install')}</button>
        {:else if $shellState.settingsPage === 'market'}
          <button class="btn text" onclick={() => openUrlInstall()}>{t('settings.installUrl')}</button>
        {/if}
      </div>
    {/if}

    {#if $shellState.settingsPage === 'general'}
      <section class="sgroup"><h2>{t('settings.library')}</h2><div class="srow"><span class="lbl">当前文章库</span><span class="val">{$shellState.library?.path || ''}</span><button class="btn text sm" onclick={() => commands.execute('core.openLibrary')}>更改…</button></div></section>
      <section class="sgroup"><h2>外观</h2><div class="srow"><span class="lbl">{t('settings.theme')}</span>{#if themes.length <= 2}<div class="seg">{#each [{ value: 'system', label: t('settings.system') }, ...themes] as theme}<button class:on={($shellState.settings.theme || 'system') === theme.value} onclick={() => set('theme', theme.value)}>{theme.label}</button>{/each}</div>{:else}<select class="select" aria-label="主题" value={String($shellState.settings.theme || 'system')} onchange={(e) => set('theme', e.currentTarget.value)}>{#each [{ value: 'system', label: t('settings.system') }, ...themes] as theme}<option value={theme.value}>{theme.label}</option>{/each}</select>{/if}</div></section>
      <section class="sgroup"><h2>编辑器</h2><div class="srow"><span class="lbl">{t('settings.editor')}</span><Choice label="编辑器插件" value={String($shellState.settings.editor || 'saffron.editor')} options={editors} onChange={(value) => { void set('editor', value); }} /></div></section>
      <section class="sgroup"><h2>界面</h2><div class="srow"><span class="lbl">{t('settings.status')}</span><button class="switch" class:on={$shellState.settings['statusBar.visible'] !== false} role="switch" aria-label="显示底栏" aria-checked={$shellState.settings['statusBar.visible'] !== false} onclick={() => set('statusBar.visible', $shellState.settings['statusBar.visible'] === false)}></button></div></section>
      <section class="sgroup"><h2>插件</h2><div class="srow"><span class="lbl">{t('settings.autoCheckUpdates')}</span><button class="switch" class:on={$shellState.settings['plugins.autoCheckUpdates'] !== false} role="switch" aria-label={t('settings.autoCheckUpdates')} aria-checked={$shellState.settings['plugins.autoCheckUpdates'] !== false} onclick={() => set('plugins.autoCheckUpdates', $shellState.settings['plugins.autoCheckUpdates'] === false)}></button></div></section>
      <section class="sgroup"><h2>网络</h2>
        <div class="srow"><span class="lbl">代理</span><div class="seg">{#each [{ value: 'inherit', label: '跟随环境' }, { value: 'direct', label: '不使用' }, { value: 'custom', label: '自定义' }] as item}<button class:on={proxy.mode === item.value} onclick={() => setProxyMode(item.value as ProxyConfig['mode'])}>{item.label}</button>{/each}</div></div>
        {#if proxy.mode === 'custom'}
          <div class="srow"><span class="lbl">代理地址</span><input class="input setting-input" aria-label="代理地址" value={proxy.url || ''} placeholder="http://127.0.0.1:7890" onchange={(e) => updateProxyField('url', e.currentTarget.value)} /></div>
          <div class="srow"><span class="lbl">绕过代理</span><input class="input setting-input" aria-label="绕过代理" value={proxy.noProxy || ''} placeholder="localhost, 127.0.0.1, .example.com" onchange={(e) => updateProxyField('noProxy', e.currentTarget.value)} /></div>
        {/if}
      </section>
      <section class="sgroup"><h2>{t('settings.update')}</h2>
        <div class="srow"><span class="lbl">{t('settings.currentVersion')}</span><span class="val">{$shellState.update?.currentVersion || ''}{#if updateText($shellState.update)} · {updateText($shellState.update)}{/if}</span>{#if $shellState.update}{#if !$shellState.update.supported}{#if $shellState.update.reason === 'linux-package'}<button class="btn text sm" onclick={openReleasePage}>{t('settings.openReleasePage')}</button>{/if}{:else if $shellState.update.state === 'available'}<button class="btn text sm" onclick={() => downloadAndInstallUpdate()}>{t('settings.downloadUpdate')}</button>{:else if $shellState.update.state === 'ready'}<button class="btn text sm" onclick={() => restartForUpdate().catch(report)}>{t('settings.restartUpdate')}</button>{:else}<button class="btn text sm" disabled={updateBusy($shellState.update)} onclick={() => checkForUpdates()}>{t('settings.checkUpdate')}</button>{/if}{/if}</div>
        <div class="srow"><span class="lbl">{t('settings.updateChannel')}</span><div class="seg">{#each [{ value: 'stable', label: t('settings.channelStable') }, { value: 'nightly', label: t('settings.channelNightly') }] as item}<button class:on={updateSource.channel === item.value} onclick={() => setUpdateChannel(item.value as UpdateSource['channel'])}>{item.label}</button>{/each}</div></div>
        <div class="srow"><span class="lbl">{t('settings.updateSource')}</span><div class="seg">{#each [{ value: 'default', label: t('settings.sourceDefault') }, { value: 'custom', label: t('settings.sourceCustom') }] as item}<button class:on={updateSource.mode === item.value} onclick={() => setUpdateSourceMode(item.value as UpdateSource['mode'])}>{item.label}</button>{/each}</div></div>
        {#if updateSource.mode === 'custom'}
          <div class="srow"><span class="lbl">{t('settings.updateSourceUrl')}</span><input class="input setting-input" aria-label={t('settings.updateSourceUrl')} value={updateSource.url || ''} placeholder={'https://example.com/{{channel}}/update.json'} onchange={(e) => updateUpdateSourceUrl(e.currentTarget.value)} /></div>
        {/if}
      </section>

    {:else if $shellState.settingsPage === 'plugins'}
      {#if $shellState.updates.length}<div class="srow updline"><span class="lbl">{t('settings.updatesAvailable', { count: $shellState.updates.length })}</span><button class="btn text sm" disabled={updatingAll} onclick={() => void updateAll()}>{t('settings.updateAll')}</button></div>{/if}
      {#if checkState !== 'idle'}<div class="srow updline"><span class="lbl" class:tone-accent={checkState === 'failed'}>{checkState === 'checking' ? '检查更新中…' : checkState === 'current' ? '已是最新' : `检查失败 · ${checkError}`}</span>{#if checkState === 'failed'}<button class="btn text sm" onclick={() => void checkUpdates()}>重试</button>{/if}</div>{/if}
      {#each $shellState.plugins as p (p.id)}
        {@const upd = $shellState.updates.find((u) => u.id === p.id)}
        <div class="srow plugin-row" data-plugin-id={p.id}>
          <span class="lbl"><span class="nm">{p.manifest?.name || p.id}</span><span class="meta">{originNames[p.origin.kind] || p.origin.kind} · {p.version}</span>{#if actionErrors[p.id]}<span class="tone-accent">{actionErrors[p.id]}</span>{/if}</span>
          {#if p.error}<span class="tone-accent">{p.error}</span>{/if}
          {#if upd}<button class="btn text sm" disabled={!!busy[p.id]} onclick={() => void updatePlugin(p.id)}>{busy[p.id] === 'update' ? t('market.updating') : actionErrors[p.id] ? '重试' : t('market.updateTo', { version: upd.to })}</button>{/if}
          {#if p.manifest?.contributes?.settings?.length || p.manifest?.contributes?.settingsPage}<button class="btn text sm" onclick={() => openSettingsPage(p.id)}>{t('market.pluginSettings')}</button>{/if}
          {#if p.removable}<button class="btn text sm" onclick={() => void uninstallPlugin(p.id)}>{t('market.uninstall')}</button>{/if}
          <span class="type">{typeNames[p.manifest?.type || 'feature']}</span>
          <span class="slot">{#if p.locked}<Icon name="lock" />{/if}</span>
          <button class="switch" class:on={p.enabled} role="switch" aria-label={p.manifest?.name || p.id} aria-checked={p.enabled} disabled={p.locked} onclick={() => backend.plugin.setEnabled(p.id, !p.enabled).catch(report)}></button>
        </div>
      {/each}

    {:else if $shellState.settingsPage === 'market'}
      {#if detail}
        {@const e = detail}
        <div class="top"><h1>{e.name}</h1>
          {#if e.state === 'none'}<button class="btn primary" disabled={!!busy[e.id]} onclick={() => installMaybePrompt(e)}>{busy[e.id] === 'install' ? t('market.installing') : t('market.install')}</button>{/if}
          {#if e.state === 'update'}<button class="btn primary" disabled={!!busy[e.id]} onclick={() => void updateEntry(e)}>{busy[e.id] === 'update' ? t('market.updating') : t('market.updateTo', { version: e.latest?.version || '' })}</button>{/if}
        </div>
        <div class="dmeta"><span class="grow">{e.author} · {e.official ? t('market.official') : t('market.community')} · {typeNames[e.type]}</span>{#if e.installed && $shellState.plugins.find((p) => p.id === e.id)?.removable}<button class="btn text sm" onclick={() => void uninstallPlugin(e.id)}>{t('market.uninstall')}</button>{/if}</div>
        {#if actionErrors[e.id]}<div class="tone-accent">{actionErrors[e.id]}</div>{/if}
        {#if e.description}<p>{e.description}</p>{/if}
        <section class="sgroup"><h2>{t('market.version')}</h2><div class="srow"><span class="lbl">{t('market.version')}</span><span class="val">{versionLine(e)}</span></div></section>
        <section class="sgroup"><h2>信息</h2><div class="srow"><span class="lbl">插件 id</span><span class="val">{e.id}</span></div><div class="srow"><span class="lbl">{t('market.repository')}</span><button class="link" onclick={() => backend.platform.openExternal(e.repository).catch(report)}>{e.repository.replace(/^https:\/\//, '')}</button></div></section>
        {#if readmeLoading || readmeHtml || readmeError}
          <section class="sgroup"><h2>{t('market.readme')}</h2>
            {#if readmeLoading}<div class="muted">加载中…</div>{:else if readmeError}<div class="tone-accent">{t('market.readmeFailed')} · {readmeError} <button class="btn text sm" onclick={() => loadReadme(e.id)}>{t('market.retry')}</button></div>{:else}<div class="readme" role="presentation" onclick={readmeClick}>{@html readmeHtml}</div>{/if}
          </section>
        {/if}
      {:else}
        <div class="msearch"><Icon name="search" /><input bind:value={marketSearch} placeholder={t('market.search')} aria-label={t('market.search')} /></div>
        <div class="mfilter">
          <div class="seg">{#each [{ v: 'all', n: t('market.all') }, { v: 'feature', n: '功能' }, { v: 'publish', n: '发布' }, { v: 'theme', n: '主题' }, { v: 'editor', n: '编辑器' }] as x}<button class:on={typeFilter === x.v} onclick={() => (typeFilter = x.v as MarketType)}>{x.n}</button>{/each}</div>
          <div class="seg"><button class:on={group === 'official'} onclick={() => (group = 'official')}>{t('market.official')}</button><button class:on={group === 'community'} onclick={() => (group = 'community')}>{t('market.community')}</button></div>
        </div>
        {#if marketError}<div class="supd"><span class="tone-accent">{t('market.loadFailed')} · {marketError}</span> <button class="btn text sm" onclick={() => void loadCatalog()}>{t('market.retry')}</button></div>
        {:else if marketLoading && !catalog}<div class="supd">加载中…</div>
        {:else if !filteredEntries.length}<div class="supd">{t('market.noMatch')}</div>
        {:else}<div class="mlist">
          {#each filteredEntries as e (e.id)}
            <div class="mrow" role="button" tabindex="0" onclick={() => void openDetail(e.id)} onkeydown={(ev) => ev.key === 'Enter' && ev.target === ev.currentTarget && void openDetail(e.id)}>
              <div class="srow">
                <span class="lbl"><span class="nm">{e.name}</span></span>
                <span class="meta">{e.author}{e.latest ? ` · ${e.latest.version}` : ''}</span>
                <span class="type">{typeNames[e.type]}</span>
                <span class="mact">
                  {#if e.state === 'none'}<button class="btn text sm" disabled={!!busy[e.id]} onclick={(ev) => { ev.stopPropagation(); installMaybePrompt(e); }}>{busy[e.id] === 'install' ? t('market.installing') : t('market.install')}</button>
                  {:else if e.state === 'update'}<button class="btn text sm" disabled={!!busy[e.id]} onclick={(ev) => { ev.stopPropagation(); void updateEntry(e); }}>{busy[e.id] === 'update' ? t('market.updating') : t('market.update')}</button>
                  {:else}<span class="ghost">{e.state === 'installed' ? t('market.installed') : t('market.incompatible')}</span>{/if}
                </span>
              </div>
              {#if actionErrors[e.id]}<div class="tone-accent">{actionErrors[e.id]}</div>{/if}
              {#if e.description}<div class="mdesc">{e.description}</div>{/if}
            </div>
          {/each}
        </div>{/if}
      {/if}

    {:else if page}
      {#each page.decls.filter((d) => !search || includes(d.title)) as d}
        <div class="srow"><span class="lbl">{d.title}</span>{#if d.type === 'boolean'}<button class="switch" class:on={Boolean(values[d.key] ?? d.default)} role="switch" aria-label={d.title} aria-checked={Boolean(values[d.key] ?? d.default)} onclick={() => set(d.key, !(values[d.key] ?? d.default), d)}></button>{:else if d.type === 'enum'}<Choice label={d.title} value={String(values[d.key] ?? d.default)} options={d.options} onChange={(value) => { void set(d.key, value, d); }} />{:else}<input class="input setting-input" aria-label={d.title} type={d.type === 'number' ? 'number' : 'text'} value={String(values[d.key] ?? d.default)} placeholder={d.type === 'string' ? d.placeholder : undefined} onchange={(e) => set(d.key, d.type === 'number' ? Number(e.currentTarget.value) : e.currentTarget.value, d)} />{/if}</div>
      {/each}
      {#if page.viewId && $views[page.pluginId + '/' + page.viewId]}{@const v = $views[page.pluginId + '/' + page.viewId]}<ViewRenderer tree={v.tree} windowId="main" onAction={v.onAction} />{/if}
    {/if}
  </div></div>
</section>
