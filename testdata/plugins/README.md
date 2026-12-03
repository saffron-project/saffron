# 插件能力验收样本

验证宿主注册、隔离与生命周期时读取。各样本的验收对应关系只见 `docs/specs/frontend/plugin-host.md` §测试插件。

执行 `node plugins/build.mjs --fixtures`，再从各子目录安装插件。每个清单的入口是其 `dist/main.js`；主题入口是 `dist/theme.css`。cap-crash 的设置开关允许分别验证激活失败与普通命令异常。cap-hang 只有执行测试命令才阻塞 Worker，不在自动测试中启动。

cap-editor 是用于切换验证的纯文本编辑器，不属于发行版内置编辑器。cap-storage 的同名键须和其他插件的同名键一起验证隔离；样本自身会实际写入、读取钥匙串，不假定原生服务成功。
