# 内置编辑器 Spec

插件：`plugins/editor-default/`，id `saffron.editor`，类型 `editor` · 需求：ED-1 ~ ED-7、NF-3 · 界面：`docs/design.md` §B3、§全局交互

## 职责

所见即所得的 Markdown 编辑器，实现编辑器插件契约（`docs/specs/packages/plugin-api.md` §编辑器插件）。编辑器内核（ProseMirror 或 CodeMirror 6）由 SP-1 决定；本 Spec 只定义与内核无关的行为，SP-1 完成后补充 §实现。

## 清单

```json
{ "id": "saffron.editor", "name": "内置编辑器", "version": "0.1.0", "apiVersion": 1,
  "type": "editor", "main": "dist/editor.js",
  "contributes": { "editor": { "name": "内置编辑器" } } }
```

## 行为

### 语法与输入（ED-1）

只产生 CommonMark 与 GFM 的标准语法。每种语法都有 Markdown 快捷输入与快捷键：

| 语法 | 快捷输入 | 快捷键 |
| --- | --- | --- |
| 一 ~ 六级标题 | 行首 `#` ~ `######` 加空格 | `Mod+Alt+1` ~ `Mod+Alt+6`；`Mod+Alt+0` 恢复正文 |
| 粗体 | `**文字**` | `Mod+B` |
| 斜体 | `*文字*` | `Mod+I` |
| 删除线 | `~~文字~~` | `Mod+Shift+X` |
| 行内代码 | `` `代码` `` | `Mod+E` |
| 代码块 | 行首 ```` ``` ```` 加语言名后回车 | `Mod+Alt+C` |
| 引用 | 行首 `>` 加空格 | `Mod+Shift+Q` |
| 无序列表 | 行首 `-` 或 `*` 加空格 | `Mod+Shift+8` |
| 有序列表 | 行首 `1.` 加空格 | `Mod+Shift+7` |
| 任务列表 | 行首 `- [ ]` 加空格 | `Mod+Shift+9` |
| 链接 | `[文字](地址)` | `Mod+K` |
| 图片 | `![说明](地址)` | `Mod+Shift+I`：插入图片语法模板，光标落在地址处 |
| 分割线 | 行首 `---` 后回车 | `Mod+Shift+-` |
| 表格 | 行首 `\| a \| b \|` 后回车 | `Mod+Alt+T`（插入 3 × 3 表格） |

以上快捷键在编辑器自己的 DOM 上处理（`docs/specs/frontend/commands.md` §快捷键），不与核心快捷键冲突（`docs/specs/frontend/commands.md` §核心命令）。图片插件的「插入图片」是额外能力（选择文件并保存到 `assets/`），语法快捷键始终属于编辑器，不随图片插件停用而消失（ED-1、PL-3）。

### 序列化规范

编辑过的内容按以下风格写出：ATX 标题；`-` 无序列表；`1.` 有序列表（按序编号）；`**` 粗体；`*` 斜体；`~~` 删除线；带语言名的围栏代码块 ```` ``` ````；表格列对齐使用 `:---`、`:---:`、`---:`；块之间空一行；文件以一个换行结束。

### 往返不丢信息（ED-3）

- 以顶层块为单位保留原文：未被编辑的块按原文字节写出，只有被编辑的块按 §序列化规范 重新写出；块之间原有的空行保留。
- 编辑器不支持的语法（脚注、数学公式、HTML 块、引用式链接定义等）作为原样块显示为等宽源码，可编辑为文本，写出时不做转换；行内的不支持语法（行内 HTML、脚注引用等）作为原样片段。
- `getBody()` 对 10 万字文档的耗时须满足 NF-3：只拼接各块缓存的 Markdown，不重新序列化未编辑的块。

### 表格（ED-2）

- 光标在表格中时显示表格工具条（`docs/design.md` §B3）：在上 / 下插入行、在左 / 右插入列、删除行列、设置当前列左 / 中 / 右对齐。
- 单元格内只允许行内格式；不支持合并单元格与单元格内换行，在单元格中按 Enter 移到下一行同一列。

### 标题与元数据（ED-4）

- 正文上方的标题输入区显示 `meta.title`；修改时调用 `host.setMeta('title', 值)`，Enter 或失焦时调用 `host.titleCommitted`，Enter 同时把光标移到正文开头。
- 其他 front matter 字段不在界面中显示，由 `document` 原样保留。

### 撤销（ED-5）

- `Mod+Z` / `Mod+Shift+Z`；每篇文章一份历史，随 `saveState` / `load` 保存与恢复。标题输入区有自己的撤销历史。

### 图片（ED-6）

- 相对路径图片经 `host.resolveImage(ref)` 换算为 `/library/<路径>` 后显示；网络图片直接加载。
- 加载失败时显示占位：图片图标与文件名（`docs/design.md` §B3），不影响编辑。
- 粘贴、拖入的文件交给 `host.drop`，返回的 Markdown 插入在光标处；返回 `undefined` 时忽略文件。

### 代码块

- 语言标签与 `[复制]` 按 `docs/design.md` §全局交互 的显示时机；`[复制]` 写入纯文本剪贴板。

## 实现

- 内核：ProseMirror（SP-1 结论见 `docs/architecture.md` §架构验证）。不 fork ProseMirror；输入转换、表格操作与原文保留都用公开的 schema、plugin、transform 能力实现。
- Markdown 解析：优先复用 `@saffron/markdown` 的 remark / mdast 结果取得顶层块类型与 source position；编辑器自行把块映射为 ProseMirror 节点。mdast 不覆盖或无法可靠往返的顶层语法映射为 `rawBlock`。
- 文档模型：顶层块对应 ProseMirror 节点。每个块节点保存 `raw`（该块原始字节对应的字符串）与 `suffix`（块后的原样空行）；支持的块同时保存结构化内容，`rawBlock` 是可编辑的等宽文本块。行内粗体、斜体、删除线、行内代码与链接对应 mark；代码块语言、表格对齐等写回所需的语法信息保存在节点 attrs。
- 块级原文保留：序列化一个块时先比较结构化内容与 `raw` 的语义内容。未编辑时直接拼接 `raw + suffix`；语义内容变化时只对该块按 §序列化规范重建，`suffix` 仍原样保留。`getBody()` 拼接各块缓存，不重新序列化未编辑块。
- 输入转换：Markdown 输入规则只扫描当前输入块，不得全文扫描并改写打开时已经存在的 Markdown；这是 SP-1 原型暴露的约束。快捷键用 ProseMirror keymap 实现，与输入规则共用同一组块 / mark 命令。
- 表格：`table` / `tableRow` / `tableCell` 是结构化节点，单元格只允许 inline 内容。增删行列与对齐操作修改结构化节点并更新该表的 `raw` 缓存；不得用整篇 Markdown 文本替换实现。
- 原文块：`rawBlock` 显示为等宽源码并可编辑；编辑后按编辑后的文本写出，不做语法转换。未编辑的 `rawBlock` 逐字节保留。
- 性能基线：SP-1 在本机 macOS WKWebView 中，约 10 万字文档按 10 次连续输入事务为一批取平均，批平均值的中位数 / p95 为末尾 0.5 / 0.6 ms、中部 0.6 / 0.7 ms（共 400 次输入）。该数字不是逐键人工输入或像素合成耗时；实现仍须按 NF-3 用真实输入与真实 Wails WebView 复测。
- 禁止：不得为了保留原文而 fork 编辑器内核；不得在每次输入时重新解析并重建整篇文档；不得把不支持的块变成只读图片或不可编辑装饰。

## 测试

- ED-1：每种语法的快捷输入与快捷键各一个用例，保存结果符合 §序列化规范。
- ED-2：增删行列、对齐、单元格内粗体与链接的往返。
- ED-3：`testdata/markdown/` 中的每篇语料打开后不编辑，`getBody()` 与原正文逐字节相同；修改一处后只有该块变化。
- ED-4：修改标题只改变 `title`。
- ED-5：两篇文章交替编辑后各自撤销互不影响。
- ED-6：库内相对路径图片与网络图片正常显示；断网时网络图片显示占位，输入不受影响。
- NF-3：10 万字文档在末尾与中部连续输入的按键到显示延迟（Playwright WebKit 为近似回归环境，另需真实 Wails WebView 的发布前手工验证，`docs/develop.md` §测试 性能）。
