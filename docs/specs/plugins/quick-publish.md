# 便捷发布 Spec

插件：`plugins/quick-publish/`，id `saffron.quick-publish`，类型 `publish` · 需求：PB-2 ~ PB-5、UI-6、CMD-3 · 界面：`docs/design.md` §C2、§C3、§D3、§D4 · 架构：`docs/assets/architecture/modules.html` 图 6、图 7（修改发布或外置窗口流程时必读）

## 职责

以卡片调度各平台发布插件：添加 / 删除 / 排序卡片，单张发布与一键发布全部，显示每张卡片在当前文章上的状态。本插件不知道任何具体平台，只经 `ctx.publish` 调用发布目标（`docs/specs/packages/plugin-api.md` §发布目标实现）。

## 清单

```json
{ "id": "saffron.quick-publish", "name": "便捷发布", "version": "0.1.0", "apiVersion": 1, "type": "publish",
  "main": "dist/main.js",
  "contributes": {
    "panels": [{ "id": "cards", "title": "便捷发布", "icon": "reicon:send", "window": true }],
    "commands": [
      { "id": "saffron.quick-publish.publishCard", "title": "发布当前卡片" },
      { "id": "saffron.quick-publish.publishAll", "title": "一键发布全部", "keybinding": "Mod+Shift+Enter" },
      { "id": "saffron.quick-publish.addCard", "title": "添加平台账号" }
    ] } }
```

清单中的 `keybinding` 取自 `docs/design.md` §全局交互 的快捷键表。

## 数据

`ctx.storage` 的 `cards`，数组顺序即显示顺序（PB-2）：

```ts
interface Card {
  id: string;                         // crypto.randomUUID()
  targetId: string;                   // 发布目标 id
  accountId: string | null;           // needsAccount 为 false 时为 null
  options: Record<string, string>;    // 卡片上的发布选项，如 { status: 'publish' }
}
```

运行时状态只在内存中（PB-5），按 `(卡片 id, 文章路径)` 保存：`publishing`（附进度文字）/ `failed`（附原因）/ `copied`。

## 行为

### 卡片显示（C2）

- 每张卡片使用 `card` 的 `selectable` 能力渲染：平台名（`TargetInfo.name`）、账号 `label`、状态行、发布选项、发布按钮；`[...]` 菜单为「账号设置」（`ctx.ui.openSettings(目标所属插件)`）与「删除卡片」。卡片选中 / 焦点变化以 `select` 操作回传，插件保存最后选中的卡片 id，供 `publishCard` 命令使用。
- 状态行优先级与按钮文字按 `docs/design.md` §C2。各状态的来源：
  - 需要配置账号：只对 `needsAccount: true` 的目标检查——`accountId` 不在 `listAccounts(targetId)` 的结果中，或目标不可用（所属插件停用）；`needsAccount: false` 的目标只看目标是否可用。
  - 最近一次成功发布：`ctx.publishHistory.list(当前文章)` 中 `platform === targetId && account === accountId` 的第一条（列表已倒序）；`needsAccount` 为 `false` 的目标只按 `platform` 匹配。
  - 待发布：以上都没有。
- 刷新：切换文章、`onDidChangeMeta` 为当前文章、`onDidChangeTargets`（含目标插件通知的账号变化）、本插件发布完成后。
- 拖动卡片排序后立即写入 `cards`。

### 添加卡片（D4、PB-2）

1. 对话框列出 `ctx.publish.list()` 的全部目标。
2. 选中 `needsAccount` 为 `false` 的目标：直接添加卡片。
3. 否则列出 `listAccounts(targetId)`，外加「添加新账号」。点击「添加新账号」时先关闭 D4 并在内存中保存向导状态与触发操作的 `windowId`，再调用 `ctx.publish.addAccount(targetId, { windowId })`；账号流程结束（成功、取消或失败）后重新打开 D4 并恢复到账号选择步骤，成功时选中新账号。这样可以避免跨插件对话框在全局单对话框队列中相互等待。D3 / D4 本身的 `showDialog` 也必须传入触发操作的 `windowId`；命令触发时使用 `'main'`。
4. 选中账号后添加卡片，`options` 取各选项的默认值。
5. 同一目标与账号可以重复添加（PB-2 允许同一平台多个账号；完全相同的卡片也不阻止）。

### 发布

- 单张（PB-3、PB-4）：点击发布按钮即调用 `ctx.publish.run(targetId, { path: 当前文章, accountId, options }, 进度回调)`，不确认。按钮为「配置」时改为打开账号设置；卡片处于 `publishing` 时禁用该卡片的发布 / 重试按钮，避免用户重复触发。宿主仍按 `(targetId, accountId, path)` 串行化，不能完全依赖界面禁用。
- `saffron.quick-publish.publishCard`：发布面板中有焦点（或最后点击过）的卡片；没有时通知「请先选中一张卡片」。
- 一键发布全部（PB-3、PB-4）：
  1. 参与的卡片：目标 `mode` 为 `api`，且不处于「需要配置账号」。没有参与的卡片时按钮不可用。
  2. 弹出 D3：列出文章标题，以及每张参与卡片的平台 · 账号与发布选项；默认焦点「取消」，`dismissible: false`。
  3. 确认后同时发布全部参与卡片，每张独立处理结果；取消则不发出任何请求。
- 结果：`published` → 清除该卡片在该文章上的运行时状态，按发布记录显示成功；`copied` → 状态 `copied`；抛错 → `failed` 并显示原因，按钮为「重试」。
- 发布进行中切换文章：发布照常完成，结果记在原文章上（PH-1），卡片显示当前文章的状态。
- 一键发布按钮上的数字为参与卡片数（`docs/design.md` §C2）。

### 外置窗口（UI-6、C3）

- 面板标题行的 `[窗口]` 调用 `ctx.ui.openWindow('cards')`；外置窗口中的 `[回到插件区]` 由核心处理（`docs/specs/frontend/shell.md` §外置窗口）。
- 视图只有一份，`setView('cards', …)` 同时用于面板与外置窗口；卡片作用于主窗口的当前文章。

## 测试

- PB-2：添加两张同平台不同账号的卡片、删除、拖动排序，重启后顺序保留；安装测试插件 `cap-publish-copy` 后无需修改本插件即可添加其卡片。
- PB-3：安装 WordPress 独立插件后，WordPress 卡片 + 复制卡片，一键发布全部只有 WordPress 卡片产生结果，剪贴板保持原内容、不打开编辑页；一张失败不影响另一张。核心界面回归使用平台无关的 API 测试替身，不依赖具体平台；`cap-publish-api` 是端到端能力验收样本。
- PB-4：确认框只列出参与卡片；取消后无任何网络请求。
- PB-5：A、B 两篇文章在同一账号下各有一条记录，按 A → B → A 切换，每步卡片显示当前文章的链接；重启后相同。
- UI-6：面板与外置窗口之间切换后卡片与状态一致；外置窗口可独立移动、缩放、关闭，主窗口关闭时一并关闭（端到端）。
