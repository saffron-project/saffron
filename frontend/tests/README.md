# 界面回归索引

修改界面或界面测试时读取。运行入口见 `AGENTS.md` §构建与验证；需求和界面编号分别以 `docs/prd.md`、`docs/design.md` §界面清单 为准。

| 路径 | 内容 | 何时必须读取 |
| --- | --- | --- |
| `frontend/tests/app.spec.ts` | 真实宿主、Worker、外置窗口、发布、布局、性能与截图回归 | 修改宿主、插件交互或界面流程时 |
| `frontend/tests/editor-ui.spec.ts` | 编辑器语法输入、表格、光标、异步图片与代码工具 | 修改编辑器交互时 |
| `frontend/tests/scrollbars.spec.ts` | 写作区与设置页滚动条的主题、尺寸与像素基线 | 修改滚动条、写作区或设置页滚动行为时 |
| `frontend/tests/app.spec.ts-snapshots/`、`frontend/tests/scrollbars.spec.ts-snapshots/` | macOS 上 Chromium / WebKit 的深浅色像素基线 | 改变对应界面的视觉或核验截图差异时 |
| `frontend/tests/editor-host.test.ts` | 保存、切换与冲突交错 | 修改文章生命周期时 |
| `frontend/tests/editor.test.ts` | Markdown 原文和语义往返 | 修改编辑器解析或序列化时 |
| `frontend/tests/bridge.test.ts`、`frontend/tests/commands.test.ts` | 桥接与命令契约 | 修改对应模块时 |
| `frontend/tests/dialogs.test.ts`、`frontend/tests/ui-contracts.test.ts` | 对话框队列和声明式交互契约 | 修改插件对话框或视图动作时 |

## 截图覆盖

`app.spec.ts` 中的 `design baselines` 用例按两个主题逐一打开界面。基线文件名包含界面编号、主题和内核；A1 同时核验 B1，D6 同时核验 B4 的暂停状态，避免为同一画面保存重复文件。C2 另有复制方式卡片与 API 卡片两种场景。

覆盖 A1、A2、A3、A4、A4-2、B1、B2、B3、B4、C1（含空状态）、C2、C3、D1、D2、D4（平台与账号步骤）、D5、D6、D7、E1、E2、E3。截图前等待字体和字数统计完成；发布历史使用固定时间，网络和凭据只在隔离的内存后端中模拟。

像素基线的平台范围见 `AGENTS.md` §构建与验证。更新基线后必须检查真实画面，再运行一次不更新基线的回归；不得仅通过更新图片消除失败。

## 性能用例

`app.spec.ts` 的 `full host 100k-character input` 使用实际外壳、编辑器宿主、内置 Worker 和内存后端：输入会经过 `markDirty`、状态更新、300 ms 内容通知与自动保存；正文序列化在内容通知或保存快照需要时执行。分别在中部和末尾输入，断言 p95 与正文落盘，并将样本附到 Playwright 测试报告。Linux CI 在 Xvfb 中设置 `SAFFRON_HEADED_WEBKIT=1`，只让 Playwright WebKit 项目以 headed 模式获得可靠帧调度；其他平台和 Chromium 不受影响。回归环境和发布前原生核验的区别见 `docs/develop.md` §测试。
