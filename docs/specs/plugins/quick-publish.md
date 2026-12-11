# 便捷发布 Spec

插件：`plugins/quick-publish/`，id `saffron.quick-publish`，类型 `publish` · 需求：PB-2 ~ PB-5、UI-6、CMD-3 · 界面：`docs/design.md` §C2、§C3、§D4 · 架构：`docs/assets/architecture/modules.html` 图 6、图 7（修改发布或外置窗口流程时必读）

## 职责

以卡片调度各平台发布插件：添加 / 删除 / 排序卡片、单张发布，显示每张卡片在当前文章上的状态。不提供一键发布全部功能（PB-4）。本插件不知道任何具体平台，只经 `ctx.publish` 调用发布目标（`docs/specs/packages/plugin-api.md` §发布目标实现）。

## 清单

```json
{ "id": "saffron.quick-publish", "name": "便捷发布", "version": "0.1.0", "apiVersion": 1, "type": "publish",
  "main": "dist/main.js",
  "contributes": {
    "panels": [{ "id": "cards", "title": "便捷发布", "icon": "reicon:send", "window": true }],
    "commands": [
      { "id": "saffron.quick-publish.publishCard", "title": "发布当前卡片" },
      { "id": "saffron.quick-publish.addCard", "title": "添加平台账号" }
    ] } }
```

## 数据

`ctx.storage` 的 `cards`，数组顺序即显示顺序（PB-2）：

```ts
interface Card {
  id: string;                         // crypto.randomUUID()
  targetId: string;                   // 发布目标 id
  accountId: string | null;           // needsAccount 为 false 时为 null
  options: Record<string, string>;    // 添加卡片时收集的 setup 配置与卡片上的发布选项，如 { url: 'https://example.com/editor' }、{ status: 'publish' }
}
```

运行时状态只在内存中（PB-5），按 `(卡片 id, 文章路径)` 保存：`publishing`（附进度文字）/ `failed`（附原因）/ `copied`。

## 行为

### 卡片显示（C2）

- 卡片结构、状态行优先级、按钮文字与菜单项的界面设计见 `docs/design.md` §C2，每张卡片使用 `card` 的 `selectable` 能力渲染。首行数据来源：平台名取 `TargetInfo.name`，账号取 `listAccounts` 匹配项的 `label`，目标配置值取卡片保存的 `setup` 字段值；「账号设置」菜单操作调用 `ctx.ui.openSettings(目标所属插件)`。卡片选中 / 焦点变化以 `select` 操作回传，插件保存最后选中的卡片 id，供 `publishCard` 命令使用。
- 状态行优先级与按钮文字按 `docs/design.md` §C2。各状态的来源：
  - 需要配置账号：只对 `needsAccount: true` 的目标检查——`accountId` 不在 `listAccounts(targetId)` 的结果中，或目标不可用（所属插件停用）；`needsAccount: false` 的目标只看目标是否可用。
  - 最近一次成功发布：`ctx.publishHistory.list(当前文章)` 中 `platform === targetId && account === accountId` 的第一条（列表已倒序）；`needsAccount` 为 `false` 的目标只按 `platform` 匹配。
  - 待发布：以上都没有。
- 刷新：切换文章、`onDidChangeMeta` 为当前文章、`onDidChangeTargets`（含目标插件通知的账号变化）、本插件发布完成后。
- 拖动卡片排序后立即写入 `cards`。

### 添加卡片（D4、PB-2）

1. 对话框列出 `ctx.publish.list()` 的全部目标。
2. 选中 `needsAccount` 为 `true` 的目标：列出 `listAccounts(targetId)`，外加「添加新账号」。点击「添加新账号」时先关闭 D4 并在内存中保存向导状态与触发操作的 `windowId`，再调用 `ctx.publish.addAccount(targetId, { windowId })`；账号流程结束（成功、取消或失败）后重新打开 D4 并恢复到账号选择步骤，成功时选中新账号。这样可以避免跨插件对话框在全局单对话框队列中相互等待。D4 本身的 `showDialog` 也必须传入触发操作的 `windowId`；命令触发时使用 `'main'`。`needsAccount` 为 `false` 时跳过此步。
3. 目标声明 `setup` 时进入目标配置表单（界面与取消行为见 `docs/design.md` §D4）：用同一来源窗口打开对话框，为每个字段渲染字符串输入框（初值为 `default`），点击「添加」后把各输入值存入卡片 `options`。没有 `setup` 时跳过此步。
4. 添加卡片时，目标 `options` 中各发布选项取默认值，并与上一步 `setup` 值一起保存；两类 key 不会冲突（契约见 `docs/specs/packages/plugin-api.md` §发布目标声明）。
5. 同一目标与账号可以重复添加（PB-2 允许同一平台多个账号；完全相同的卡片也不阻止）。

### 发布

- 单张（PB-3、PB-4）：点击发布按钮即调用 `ctx.publish.run(targetId, { path: 当前文章, accountId, options }, 进度回调)`，不确认。按钮为「配置」时改为打开账号设置；卡片处于 `publishing` 时禁用该卡片的发布 / 重试按钮，避免用户重复触发。宿主仍按 `(targetId, accountId, path)` 串行化，不能完全依赖界面禁用。
- `saffron.quick-publish.publishCard`：发布面板中有焦点（或最后点击过）的卡片；没有时通知「请先选中一张卡片」。
- 不注册一键发布命令，也不在卡片列表视图或命令面板中提供一键发布入口（PB-4）。
- 结果：`published` → 清除该卡片在该文章上的运行时状态，按发布记录显示成功；`copied` → 状态 `copied`；抛错 → `failed` 并显示原因，按钮为「重试」。
- 发布进行中切换文章：发布照常完成，结果记在原文章上（PH-1），卡片显示当前文章的状态。
- 卡片列表下方的添加操作按 `docs/design.md` §C2；实现时使用 `variant: 'text'` 与 `trailingIcon: 'plus'`，面板级左边界由宿主视图样式处理。

### 外置窗口（UI-6、C3）

- 面板标题行的 `[窗口]` 调用 `ctx.ui.openWindow('cards')`；外置窗口中的 `[回到插件区]` 由核心处理（`docs/specs/frontend/shell.md` §外置窗口）。
- 视图只有一份，`setView('cards', …)` 同时用于面板与外置窗口；卡片作用于主窗口的当前文章。

## 测试

- PB-2：添加两张同平台不同账号的卡片、删除、拖动排序，重启后顺序与 setup 配置保留；安装测试插件 `cap-publish-copy` 后无需修改本插件即可添加其卡片。
- PB-3：安装 WordPress 独立插件后，WordPress 卡片单独发布产生结果；复制卡片单独发布会写入剪贴板并打开编辑页；一张失败不影响另一张。核心界面回归使用平台无关的 API 测试替身，不依赖具体平台；`cap-publish-api` 是端到端能力验收样本。
- PB-4：界面、命令清单与快捷键中没有一键发布；单张卡片点击后立即发出该卡片的发布请求。
- PB-5：A、B 两篇文章在同一账号下各有一条记录，按 A → B → A 切换，每步卡片显示当前文章的链接；重启后相同。
- UI-6：面板与外置窗口之间切换后卡片与状态一致；外置窗口可独立移动、缩放、关闭，主窗口关闭时一并关闭（端到端）。
