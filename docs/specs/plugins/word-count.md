# 字数统计 Spec

插件：`plugins/word-count/`，id `saffron.word-count`，类型 `feature` · 需求：WC-1 · 界面：`docs/design.md` §B4

## 职责

在底栏右侧显示当前文章的字数，随输入更新。计数规则由 `@saffron/markdown` 的 `wordCount` 实现（`docs/specs/packages/markdown.md` §字数统计）。

## 清单

```json
{ "id": "saffron.word-count", "name": "字数统计", "version": "0.1.0", "apiVersion": 1, "type": "feature",
  "main": "dist/main.js",
  "contributes": { "statusItems": [{ "id": "count", "align": "right" }] } }
```

## 行为

- 激活后读取 `ctx.workspace.getCurrentContent()` 计算一次，并订阅 `onDidChangeContent`（已合并 300 ms）与 `onDidChangeCurrent`。
- 显示 `ctx.ui.setStatus('count', { text: '<数字> 字' })`，数字千位分隔，如「1,024 字」；没有打开文章时 `setStatus('count', null)`。
- 上一次计算尚未完成时到来的新内容只保留最新一份，计算完成后再处理。

## 测试

- 正文「Saffron 是写作工具，v2 版本。」显示「9 字」（WC-1）。
- 连续输入时显示随之更新；切换文章后显示新文章的字数。
