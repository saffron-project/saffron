import { type Manifest, SaffronError } from './types.js';
export function validateManifest(value: unknown): Manifest {
  const m = value as Manifest;
  const fail = (message: string): never => {
    throw new SaffronError('invalid', message);
  };
  const local = (s: unknown) =>
    typeof s === 'string' && /^[a-z0-9-]+$/.test(s) && s !== 'dialog';
  const path = (s: unknown) =>
    typeof s === 'string' &&
    !!s &&
    !s.startsWith('/') &&
    !s.includes('\\') &&
    s.split('/').every((p) => p && p !== '.' && p !== '..');
  const reservedKey = (k: unknown) =>
    typeof k === 'string' &&
    (k.startsWith('$') ||
      k === '__proto__' ||
      k === 'prototype' ||
      k === 'constructor');
  if (
    !m ||
    !/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(m.id) ||
    !m.name ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(m.version) ||
    m.apiVersion !== 1 ||
    !['editor', 'publish', 'feature', 'theme'].includes(m.type)
  )
    fail('插件清单无效');
  const c = m.contributes ?? {};
  if (m.type === 'theme' ? m.main !== undefined : !path(m.main))
    fail('插件入口无效');
  if (
    (m.type === 'editor') !== !!c.editor ||
    (m.type === 'theme') !== !!c.themes?.length ||
    (c.publishTargets && m.type !== 'publish')
  )
    fail('插件类型与贡献点不匹配');
  if (
    ['theme', 'editor'].includes(m.type) &&
    [
      c.commands,
      c.panels,
      c.statusItems,
      c.settingsPage,
      c.publishTargets,
    ].some((v) => v !== undefined)
  )
    fail('该插件类型不得声明 Worker 贡献点');
  for (const [list, key] of [
    [c.commands, 'id'],
    [c.panels, 'id'],
    [c.statusItems, 'id'],
    [c.themes, 'id'],
    [c.settings, 'key'],
    [c.publishTargets, 'id'],
  ] as const) {
    const seen = new Set();
    for (const item of list ?? []) {
      const id = (item as any)[key];
      if (typeof id !== 'string' || !id || seen.has(id))
        fail('贡献点标识重复或无效');
      seen.add(id);
      if (key === 'id' && list !== c.commands && !local(id))
        fail('局部标识无效');
    }
  }
  for (const cmd of c.commands ?? [])
    if (!cmd.id.startsWith(m.id + '.') || cmd.id.length === m.id.length + 1)
      fail('命令必须带插件前缀');
  for (const panel of c.panels ?? [])
    if (!panel.icon.startsWith('reicon:') && !path(panel.icon))
      fail('图标路径无效');
  for (const theme of c.themes ?? [])
    if (!path(theme.css) || !['light', 'dark'].includes(theme.kind))
      fail('主题无效');
  if (c.settingsPage && !local(c.settingsPage.view)) fail('视图标识无效');
  for (const setting of c.settings ?? []) {
    if (setting.type === 'enum') {
      if (!setting.options.some((o) => o.value === setting.default))
        fail('设置默认值无效');
    } else if (typeof setting.default !== setting.type)
      fail('设置默认值类型错误');
    if (
      setting.type === 'number' &&
      (!Number.isFinite(setting.default) ||
        (setting.min !== undefined && setting.default < setting.min) ||
        (setting.max !== undefined && setting.default > setting.max))
    )
      fail('设置默认值越界');
  }
  for (const target of c.publishTargets ?? []) {
    if (
      !['api', 'copy'].includes(target.mode) ||
      typeof target.needsAccount !== 'boolean'
    )
      fail('发布目标无效');
    if (
      (target.setup !== undefined && !Array.isArray(target.setup)) ||
      (target.options !== undefined && !Array.isArray(target.options))
    )
      fail('发布目标无效');
    const keys = new Set();
    for (const field of target.setup ?? []) {
      if (
        !field ||
        typeof field.key !== 'string' ||
        !field.key ||
        reservedKey(field.key) ||
        typeof field.title !== 'string' ||
        !field.title ||
        field.type !== 'string' ||
        typeof field.default !== 'string' ||
        (field.placeholder !== undefined &&
          typeof field.placeholder !== 'string') ||
        keys.has(field.key)
      )
        fail('发布目标配置无效');
      keys.add(field.key);
    }
    for (const option of target.options ?? []) {
      if (
        !option ||
        typeof option.key !== 'string' ||
        !option.key ||
        reservedKey(option.key) ||
        keys.has(option.key) ||
        !Array.isArray(option.choices) ||
        !option.choices.some((v) => v.value === option.default)
      )
        fail('发布选项无效');
      keys.add(option.key);
    }
  }
  return m;
}
