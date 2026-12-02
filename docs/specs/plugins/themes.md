# 浅色 / 深色主题 Spec

插件：`plugins/theme-light/`（id `saffron.theme-light`）、`plugins/theme-dark/`（id `saffron.theme-dark`），类型 `theme` · 需求：PL-5 · 界面：`docs/design.md` §色彩、§字体

## 职责

提供两个内置主题。主题插件的契约见 `docs/specs/packages/plugin-api.md` §主题插件，变量清单见 `docs/specs/frontend/ui-kit.md` §主题变量；如何选用主题见 `docs/specs/frontend/shell.md` §主题。

## 清单

```json
{ "id": "saffron.theme-light", "name": "浅色主题", "version": "0.1.0", "apiVersion": 1, "type": "theme",
  "contributes": { "themes": [{ "id": "light", "name": "浅色", "kind": "light", "css": "dist/theme.css" }] } }
```

深色主题相同，`id` 为 `saffron.theme-dark`、主题 `dark`、`kind: "dark"`。主题的源 CSS 构建后必须复制到插件的 `dist/theme.css`，与核心只嵌入 `dist/` 的规则一致。

## 取值

- 颜色取 `docs/design.md` §色彩 的浅色 / 深色两列；`--scrim`、`--float` 取原型 `docs/assets/design/prototype/style.css` 中的值。
- 字体：`--font`、`--font-bold`、`--mono` 分别对应 `docs/design.md` §字体 表中的界面与正文、加粗、代码三行，字体名与字重决策不复述。

## 字体打包

- 字体文件放在 `plugins/_shared/fonts/`，两个主题插件的 CSS 以 `/plugins/_shared/fonts/…` 引用，不重复打包（`docs/specs/core/plugin.md` §来源）。
- 打包的字重只包含 `docs/design.md` §字体 中用到的那些；全部离线可用（NF-4）。
- 字体授权文件（OFL）随字体放在同一文件夹。

## 测试

- 两个主题下的截图基线（`docs/specs/frontend/shell.md` §测试）。
- 断网时字体正常加载。
- 两个主题插件都停用后，界面使用 `ui-kit` 内置的浅色 fallback 变量，仍可使用（`docs/specs/frontend/ui-kit.md` §主题变量）。
