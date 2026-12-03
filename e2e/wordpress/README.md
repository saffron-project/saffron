# WordPress REST 契约环境

修改 WordPress REST 发布时读取本目录；规范见 `docs/specs/plugins/wordpress.md` §测试。

运行 `sh e2e/wordpress/run.sh`。依赖本机 Docker Compose 和已安装的根 pnpm workspace。脚本覆盖 WordPress 5.6.2 与 7.1.4 的固定链接开关矩阵，初始化本地测试账号及应用密码，运行真实 REST 契约，退出清理容器。测试端口为 9080。

Docker Hub 在 2026-12-03 核验 `wordpress:5.6.2-php7.4-apache`、`mariadb:10.11.14` 存在。当前稳定版 7.1.5 的镜像更新时间为 2026-11-29，受超过七天的版本要求约束，默认采用 7.1.4；最新稳定版矩阵须在其满足版本年龄要求后更新。可单独通过 `WORDPRESS_IMAGE` 启动 compose 配置验证指定版本。

容器用的 HTTP 应用密码开关仅用于此隔离环境。真实平台验证与钥匙串仍走宿主 `ctx`。本机没有 Docker 时此矩阵无法执行，不视为通过；普通 Vitest 默认跳过需要环境变量的真实 REST 用例。
