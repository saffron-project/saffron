# markdown Spec

模块：`packages/markdown/`（npm 包 `@saffron/markdown`） · 需求：ED-1、WC-1、WP-2、WP-3、CP-1、MK-3

## 职责

插件共用的 Markdown 处理：解析为 mdast、转换为 HTML、收集图片引用、统计字数。只处理正文，front matter 由 Go `document` 拆分（`docs/specs/core/document.md` §解析）。编辑器内部的解析与序列化由编辑器插件负责（`docs/specs/plugins/editor-default.md`），可复用本包的解析结果，但不依赖本包做序列化。

## 接口

```ts
import type { Root } from 'mdast';

export function parse(body: string): Root;          // remark-parse + remark-gfm
export function images(tree: Root): { node: Image | ImageReference; url: string }[];  // 按出现顺序；引用式图片的 url 取对应 definition 的目标，无定义或定义为空时跳过
export function toHtml(tree: Root, opts?: HtmlOptions): string;
export function wordCount(tree: Root): number;

interface HtmlOptions {
  rewriteImage?(url: string): string;               // 同步查表；调用方先用 images() 收集并异步建立原 URL → 新 URL 映射
  inlineStyles?: Record<string, string>;            // 按标签名附加 style 属性（CP-1）
  untrusted?: boolean;                              // 渲染不可信内容（插件 README，MK-3），见 §转 HTML
}
```

## 行为

### 解析

- 支持 CommonMark 与 GFM（表格、删除线、任务列表、自动链接）；不启用脚注、数学公式等扩展。正文中如有这些语法，按 CommonMark 规则作为普通文本或 HTML 处理。
- `images()` 同时覆盖直接图片 `![a](url)` 与引用式图片 `![a][id]`：引用式按 `definition` 解析出目标地址，两种节点混在一起时按在正文中的出现顺序返回（WP-3 要求本地图片全部上传，引用式也不例外）。

### 转 HTML

- 经 `remark-rehype`（`allowDangerousHtml: true`）与 `rehype-stringify`（`allowDangerousHtml: true`）：正文中的原始 HTML 原样输出，因为内容是作者自己写的。
- 任务列表输出为禁用的 `<input type="checkbox">`；表格对齐输出为 `style="text-align:…"`；代码块输出 `<pre><code class="language-xx">`。
- 标题（`title`）不输出到 HTML，由发布插件按平台单独处理。
- `untrusted: true`（插件 README，MK-3）：转换前遍历 mdast，删除 `html` 节点（原始 HTML 不输出）；链接只保留 `http:` / `https:` / `mailto:` 地址，其他地址（含 `javascript:`、`data:`、相对地址）的链接退化为其文字；图片只保留 `https:` 地址，其他图片退化为 alt 文字。`remark-rehype` 与 `rehype-stringify` 此时不开启 `allowDangerousHtml`。不引入额外的 sanitize 依赖：输入只经 remark 解析，输出元素集合由 mdast 节点类型决定。

### 字数统计（WC-1）

遍历 mdast，只统计以下节点中的文字：`text`、`inlineCode`、`code`（代码块内容）。跳过 `html`、`image`、`imageReference`、`definition`；链接只统计其子节点中的显示文字。

对每段文字：

1. 每个 CJK 字符计 1：Unicode 脚本为 Han、Hiragana、Katakana、Hangul 的字符，以及 CJK 兼容表意文字。
2. 其余字符中，连续的英文字母与数字（ASCII `a-z`、`A-Z`、`0-9`）计 1（按 WC-1 字面规则；带附加符号的拉丁字母、西里尔字母等不计入，如需扩大范围先更新 WC-1）。
3. 标点、符号、空白不计。

示例：「Saffron 是写作工具，v2 版本。」计为 9（`Saffron` 1、`是写作工具` 5、`v2` 1、`版本` 2）。

## 测试

- 链接与图片的协议过滤同时覆盖行内写法与引用式写法（`link` / `linkReference` / `image` / `imageReference` / `definition` 节点）：引用式链接经 `definition` 解析后的地址按同一规则过滤。
- `untrusted`：`<script>`、`<img onerror>` 等原始 HTML 不出现在输出中；`javascript:` 链接与 `http:` / `data:` 图片被退化；http / https / mailto 链接与 https 图片保留。
- WC-1 的例句计为 9；front matter 不在输入中；图片 alt、链接地址、HTML 标签不计；链接显示文字计入。
- 对 ED-1 每种语法的 `toHtml` 输出做快照测试（WP-2、CP-1 的依据）。
- `rewriteImage` 只作用于图片，不影响链接。
- 性能：10 万字正文的 `parse` + `wordCount` 在参考环境中不超过 300 ms（字数统计在 Worker 中运行，不阻塞输入）。
