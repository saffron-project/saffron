---
title: 插件开发
weight: 2
---

## 适用范围

本指南说明独立插件从创建存储库、开发、验证到发布插件市场的完整流程。清单字段、`ctx` API、生命周期、错误类型、贡献点与打包约束的唯一权威定义是源码仓库的 `docs/specs/packages/plugin-api.md`；本页不复述契约细节，操作步骤中涉及的约束以引用为准。两者不一致时以该 Spec 为准，并修正本页。

## 插件形态

每个可安装插件是一个目录，根目录包含 `saffron-plugin.json`，运行时代码与资源放在目录内；独立插件的源代码存储库通常还包含测试、构建与发布配置，但这些开发文件不应进入最终安装产物，除非清单或运行时确实引用它们。插件目录不要包含符号链接。

插件类型、类型与贡献点的匹配规则以 `docs/specs/packages/plugin-api.md` §清单 为准。简要分工：

- 功能与发布插件在 Worker 中运行，只能通过 `ctx` 使用文章、设置、私有存储、网络代理、系统能力与声明式视图。发布插件声明目标时的卡片配置（`setup`）与发布选项（`options`）契约见 `docs/specs/packages/plugin-api.md` §发布目标声明。
- 编辑器插件在主线程运行，通过编辑器契约与宿主交互。
- 主题插件只提供样式资源，不运行 JavaScript。

使用声明式视图节点构造面板、卡片、表单与设置页，由宿主统一渲染；不要依赖桌面应用内部模块。插件界面文案使用中文。

`ctx.net.fetch` 默认依次使用 Saffron 全局代理、环境变量与 Windows 系统代理。插件需要自己的代理设置时，按插件设置项契约声明设置，并在调用 `ctx.net.fetch` 时把用户选择转换为 `proxy` 传入；显式传入的代理优先于 Saffron 全局代理。契约见 `docs/specs/packages/plugin-api.md` §ctx。

## 创建存储库

建议一个插件使用一个独立的 Git 存储库。以功能或发布插件为例，推荐布局：

```text
saffron-plugin-example/
├── saffron-plugin.json       # 运行清单
├── src/
│   └── main.ts               # Worker 入口
├── scripts/
│   └── package-plugin.mjs    # 生成安装产物
├── docs/
│   └── spec.md               # 插件行为契约（建议）
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── vite.config.ts
├── README.md                 # 用户安装与使用说明
├── .gitignore
└── .editorconfig
```

编辑器与主题插件按契约替换入口或资源；例如主题没有 `main`，但需要把清单中声明的 CSS 与字体文件复制进安装产物。

`.gitignore` 至少应包含：

```gitignore
node_modules/
dist/
release/
.env
.env.*
!.env.example
```

开发期遵守以下存储库约定：

- `package.json` 中的版本与 `saffron-plugin.json` 的 `version` 保持一致，发布时再以该版本创建 Release。
- 清单中的 `repository` 使用规范的 GitHub HTTPS 地址，不加 `.git`、分支或尾部斜杠；准备进入插件市场时必须与实际公开存储库一致。
- README 面向用户写清安装、账号或凭据准备、使用步骤与限制；插件市场会展示它。
- 凭据只能写入 `ctx.secrets`，不要写入设置项、插件存储、日志或存储库；相关契约见 `docs/specs/packages/plugin-api.md` §设置项 与 §ctx。
- 行为变更同步更新插件自己的 Spec 与测试，避免只从实现反向推断行为。

## 依赖与脚本

`@saffron/plugin-api` 当前不发布到 npm，独立插件通过 Git 依赖引用 Saffron 仓库。`package.json` 示例：

```json
{
  "name": "saffron-plugin-example",
  "private": true,
  "type": "module",
  "version": "0.1.0",
  "packageManager": "pnpm@10.20.0",
  "scripts": {
    "build": "vite build",
    "check": "tsc --noEmit",
    "test": "vitest run src",
    "package:plugin": "pnpm build && node scripts/package-plugin.mjs"
  },
  "dependencies": {
    "@saffron/plugin-api": "github:saffron-project/saffron#<固定提交>&path:/packages/plugin-api",
    "@saffron/markdown": "github:saffron-project/saffron#<固定提交>&path:/packages/markdown"
  },
  "devDependencies": {
    "typescript": "5.9.3",
    "vite": "6.1.0",
    "vitest": "3.2.4"
  }
}
```

只需要插件 API 时可以去掉 `@saffron/markdown`，同时移除下文 TypeScript 与 Vite 配置中的对应 paths 和 alias。使用多个 Saffron 包时，把它们固定到同一个 Saffron 提交，并提交 `pnpm-lock.yaml`；不要使用浮动分支或 `latest`。升级 API 时同时更新这些依赖、锁文件、插件代码与测试。没有 Saffron 仓库访问权限的作者无法安装这种 Git 依赖，也无法阅读上文引用的仓库内 Spec；对外开放插件开发前，需要先公开 Saffron 仓库或把插件 API 以可公开安装的形式发布。

## TypeScript 与打包配置

Git 依赖不会先构建 Saffron 共享包，因此 TypeScript 与 Vite 都直接指向包源码。`tsconfig.json` 示例：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true,
    "lib": ["ES2022", "DOM"],
    "paths": {
      "@saffron/plugin-api": ["./node_modules/@saffron/plugin-api/src/index.ts"],
      "@saffron/markdown": ["./node_modules/@saffron/markdown/src/index.ts"]
    }
  },
  "include": ["src/**/*.ts"]
}
```

功能与发布插件的 `vite.config.ts` 示例：

```ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    conditions: ['worker', 'module', 'production'],
    alias: {
      '@saffron/plugin-api': path.join(
        root,
        'node_modules/@saffron/plugin-api/src/index.ts',
      ),
      '@saffron/markdown': path.join(
        root,
        'node_modules/@saffron/markdown/src/index.ts',
      ),
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: path.join(root, 'src/main.ts'),
      formats: ['es'],
      fileName: () => 'main.js',
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
```

`inlineDynamicImports` 用于产生单文件入口。运行时代码不得从 CDN 或裸包名加载依赖；完整打包约束见 `docs/specs/packages/plugin-api.md` §打包约束。编辑器插件运行环境不同于 Worker，应在插件自己的 Spec 中明确需要的 DOM 能力，并按同一原则打成单文件。

## 生成安装产物

安装产物只需要清单与运行时引用的文件。功能或发布插件的 `scripts/package-plugin.mjs` 可以从下面的示例改写：

```js
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const out = join('release', 'saffron-plugin-example');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('saffron-plugin.json', join(out, 'saffron-plugin.json'));
mkdirSync(join(out, 'dist'), { recursive: true });
cpSync(join('dist', 'main.js'), join(out, 'dist', 'main.js'));
console.log(out);
```

如果清单引用了 SVG 图标、主题 CSS、字体或其他资源，也必须用相同相对路径复制到 `release/saffron-plugin-example/`。最终 zip 要压缩该目录的**内容**，不是压缩外层目录；也就是解压后根目录直接看到 `saffron-plugin.json`。例如：

```sh
(cd release/saffron-plugin-example && zip -r ../saffron-plugin-example-0.1.0.zip .)
```

zip 结构、大小、文件数与符号链接限制见 `docs/specs/packages/plugin-api.md` §打包约束。

## 本地验证

每次行为变更至少执行：

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm package:plugin
```

然后在 Saffron 的插件管理中安装 `release/saffron-plugin-example/` 目录，至少手动验证：

1. 插件能启用、停用、重新启用，重启应用后状态正确；
2. 清单中声明的命令、面板、设置页或发布目标都有对应实现；
3. 成功路径与一个失败路径的用户可见中文文案正确；
4. 需要网络或系统能力时只通过 `ctx` 调用；
5. 升级版本号后，同 id 的新版本能替换旧版本。

## 发布与插件市场

插件市场的正式收录与 Release 校验规则由 `saffron-project/saffron-plugins` 仓库维护；提交收录前阅读该仓库的 `README.md` §收录插件 与 §Release 要求，以及 `docs/specs/core/market.md` §插件索引。推荐流程：

1. 让插件存储库可公开访问；插件市场 CI 需要匿名读取仓库与 Release 资产。
2. 确认 `saffron-plugin.json` 中的 `id`、`version`、`apiVersion`、`author`、`description`、`repository`、贡献点与 `minAppVersion`（如需要）符合 API Spec；插件市场收录额外要求 `author`、`description` 与 `repository` 非空。
3. 执行 `pnpm package:plugin`，并按 §生成安装产物 的规则把安装目录内容打成一个 zip。
4. 在插件存储库创建 GitHub Release，标签使用 `v<version>`，并上传这个 zip 作为唯一 zip asset。
5. 首次进入插件市场时，在 `saffron-project/saffron-plugins` 提交 pull request，于 `registry/` 新增以插件 id 命名的 JSON 文件，内容只包含 `id` 与 `repository`：

   ```json
   {
     "id": "example.plugin",
     "repository": "https://github.com/<owner>/<repo>"
   }
   ```

6. 登记合并后，后续只要在同一仓库发布满足要求的新 GitHub Release，索引 CI 会自动收录；无需再次修改登记文件。

如果某个 Release 没有进入索引，先按 `saffron-plugins` 仓库的 Release 要求逐项核对标签、zip 结构、清单字段与资产数量；本地可运行该仓库的 `scripts/generate-index.py` 复现索引生成结果。

## 参考实现

以下第一方插件是可参考的完整存储库配置：

- WordPress 发布插件：<https://github.com/saffron-project/saffron-plugin-wordpress>
- Telegram 发布插件：<https://github.com/saffron-project/saffron-plugin-telegram>

参考实现展示了固定 Saffron 依赖、Worker 单文件构建、安装产物脚本、中文文案、单元测试与发布清单。复制配置时仍需以当前 API Spec 为准。
