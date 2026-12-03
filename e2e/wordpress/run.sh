#!/bin/sh
set -eu
cd "$(dirname "$0")"
# 每个矩阵项使用独立 compose project，退出时回收测试容器及其数据。
for image in wordpress:5.6.2-php7.4-apache wordpress:7.1.4-php8.3-apache; do
  export WORDPRESS_IMAGE="$image" WORDPRESS_PORT=9080
  export COMPOSE_PROJECT_NAME=saffron-wordpress-contract
  cleanup() { docker compose down -v; }
  trap cleanup EXIT HUP INT TERM
  docker compose up -d --wait
  # Apache 镜像首启复制 WordPress 文件，等待入口完成。
  attempts=0
  until docker compose exec -T wordpress test -f /var/www/html/wp-config.php; do
    attempts=$((attempts + 1)); [ "$attempts" -lt 60 ]; sleep 1
  done
  for PRETTY_LINKS in 0 1; do
    export PRETTY_LINKS SAFFRON_WORDPRESS_URL=http://localhost:9080
    SAFFRON_WORDPRESS_PASSWORD=$(docker compose exec -T -e CONTRACT_SITE="$SAFFRON_WORDPRESS_URL" -e PRETTY_LINKS="$PRETTY_LINKS" wordpress php /tmp/init.php)
    export SAFFRON_WORDPRESS_PASSWORD
    pnpm exec vitest run contract.test.ts
  done
  cleanup
  trap - EXIT HUP INT TERM
done
