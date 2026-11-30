# 内置编辑器 Spec

插件：`plugins/editor-default/`，id `saffron.editor`，类型 `editor` · 需求：ED-1 ~ ED-7、NF-3 · 界面：`docs/design.md` §B3、§全局交互 · 待验证：`docs/architecture.md` §待验证 SP-1

## 职责

所见即所得的 Markdown 编辑器，实现编辑器插件契约（`docs/specs/packages/plugin-api.md` §编辑器插件）。编辑器内核（ProseMirror 或 CodeMirror 6）由 SP-1 决定；本 Spec 只定义与内核无关的行为，SP-1 完成后补充 §实现。

## 清单

```json
{ "id": "saffron.editor", "name": "内置编辑器", "version": "0.1.0", "apiVersion": 1,
  "type": "editor", "main": "dist/editor.js",
  "contributes": { "editor": { "id": "default", "name": "内置编辑器" } } }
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
| 图片 | `![说明](地址)` | `Mod+Shift+I`，由图片插件的「插入图片」命令提供（`docs/specs/plugins/image.md`），编辑器不处理该快捷键 |
| 分割线 | 行首 `---` 后回车 | `Mod+Shift+-` |
| 表格 | 行首 `\| a \| b \|` 后回车 | `Mod+Alt+T`（插入 3 × 3 表格） |

以上快捷键不与核心快捷键冲突（`docs/specs/frontend/commands.md` §核心命令）。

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

待 SP-1 结束后补充：内核、文档模型与 Markdown 节点的对应、块级原文保留的实现方式、性能实测结果。

## 测试

- ED-1：每种语法的快捷输入与快捷键各一个用例，保存结果符合 §序列化规范。
- ED-2：增删行列、对齐、单元格内粗体与链接的往返。
- ED-3：`testdata/markdown/` 中的每篇语料打开后不编辑，`getBody()` 与原正文逐字节相同；修改一处后只有该块变化。
- ED-4：修改标题只改变 `title`。
- ED-5：两篇文章交替编辑后各自撤销互不影响。
- ED-6：断网时网络图片显示占位，输入不受影响。
- NF-3：10 万字文档在末尾与中部连续输入的按键到显示延迟（Playwright WebKit，`docs/develop.md` §测试 性能）。
