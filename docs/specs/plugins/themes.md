# 浅色 / 深色主题 Spec

插件：`plugins/theme-light/`（id `saffron.theme-light`）、`plugins/theme-dark/`（id `saffron.theme-dark`），类型 `theme` · 需求：PL-5 · 界面：`docs/design.md` §色彩、§字体

## 职责

提供两个内置主题。主题插件的契约见 `docs/specs/packages/plugin-api.md` §主题插件，变量清单见 `docs/specs/frontend/ui-kit.md` §主题变量；如何选用主题见 `docs/specs/frontend/shell.md` §主题。

## 清单

```json
{ "id": "saffron.theme-light", "name": "浅色主题", "version": "0.1.0", "apiVersion": 1, "type": "theme",
  "contributes": { "themes": [{ "id": "light", "name": "浅色", "kind": "light", "css": "theme.css" }] } }
```

深色主题相同，`id` 为 `saffron.theme-dark`、主题 `dark`、`kind: "dark"`。

## 取值

- 颜色取 `docs/design.md` §色彩 的浅色 / 深色两列；`--scrim`、`--float` 取原型 `docs/assets/design/prototype/style.css` 中的值。
- 字体按 `docs/design.md` §字体：`--font` 为 Geist Serif 与 Noto Serif SC，`--font-bold` 为 Geist 静态 SemiBold / Bold 与 Noto Serif SC，`--mono` 为 Geist Mono 与 Noto Serif SC。

## 字体打包

- 字体文件放在 `plugins/_shared/fonts/`，两个主题插件的 CSS 以 `/plugins/_shared/fonts/…` 引用，不重复打包（`docs/specs/core/plugin.md` §来源）。
- 打包的字重只包含 `docs/design.md` §字体 中用到的：Geist Serif Regular、Geist 静态 600 / 700、Geist Mono 可变字体、Noto Serif SC 可变字体；全部离线可用（NF-4）。
- 字体授权文件（OFL）随字体放在同一文件夹。

## 测试

- 两个主题下的截图基线（`docs/specs/frontend/shell.md` §测试）。
- 断网时字体正常加载。
- 两个主题插件都停用后，界面回退到浅色主题的变量取值，仍可使用。
