# SP-1 编辑器内核 spike

目的：验证 `docs/architecture.md` §待验证 SP-1。这里是临时代码，结论写回文档后会按 `docs/develop.md` §Spike 任务删除。

## 运行

```sh
python3 tools/install_deps.py
esbuild src/main.js --bundle --format=iife --outfile=bundle.js
python3 -m http.server 8765 --bind 127.0.0.1
clang -fobjc-arc -O2 tools/webkit_runner.m -framework Cocoa -framework WebKit -o tools/webkit_runner
tools/webkit_runner http://127.0.0.1:8765/index.html
```

本机 npm 请求异常挂起，`tools/install_deps.py` 只作为这个临时 spike 的最小 registry tarball 安装器，不是项目依赖管理方案。`results.webkit.json` 是本机 macOS WKWebView 的实测输出。
