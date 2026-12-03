# 共享包集成

修改共享包构建与宿主通信时读取本文件。权威契约见 `docs/specs/packages/plugin-api.md`、`docs/specs/packages/markdown.md`。

## 构建

安装根 workspace 后，先运行 `pnpm --filter @saffron/plugin-api build` 与 `pnpm --filter @saffron/markdown build`。包入口为 `dist/index.js`，声明为 `dist/index.d.ts`。Markdown 包不提供序列化；未知语法的原文与块间空白由编辑器按 source position 保留。

依赖在 2026-12-03 查询 npm registry 的版本与发布时间：TypeScript 5.9.3（2025-09-30）、Vitest 3.2.4（2025-06-17）、Vite 6.1.0（2025-02-05）、unified 11.0.5（2024-06-19）、remark-parse 11.0.0（2023-09-18）、remark-gfm 4.0.1（2025-02-10）、remark-rehype 11.1.2（2025-04-02）、rehype-stringify 10.0.1（2024-09-27）、@types/mdast 4.0.4（2024-05-14）。版本均超过七天，锁文件由根 workspace 维护。

## Worker 传输集成

`@saffron/plugin-api` 除 Spec 类型外导出 `RpcPeer`、`createPluginContext`、`installWorker`、`serializeError`、`deserializeError`、`resolve`（别名 `resolveReference`）和 `validateManifest`。内置 Worker 通过 `definePlugin` 自动安装运行时；主线程导入不会启动 Worker。

宿主可复用 `RpcPeer`，避免维护两套编码器：

```ts
const peer = new RpcPeer(worker);
peer.handle('storage.get', key => storage.get(pluginId, key));
// 按 ctx 的完整方法名注册其余处理者；订阅方法接收解码后的回调。
await peer.request('activate', [{ manifest, settings }], 10000);
```

消息的判别字段是 `type`。回调为 `{ $cb: id }`；字节为 `{ $bytes: ArrayBuffer, byteOffset, byteLength }`，原始底层缓冲区随 postMessage 转移。需要保留数据的调用方先复制。宿主用 `peer.on('commands.enabled', ({id, enabled}) => …)` 接收命令状态；注册方法返回可供宿主撤销的注册 id，收到 `cb.dispose` 事件时撤销该 id。运行时的 `dispose()` 只释放自己持有的本地函数引用；`cb.dispose` 仅用于注销远端注册标识，不能删除接收端的回调。宿主在 Worker 停止时调用 `peer.close()`，拒绝全部未完成请求。

`settings:changed` 事件的 `{key,value}` 更新同步快照；`settings.onDidChange` 及其他订阅经同名 RPC 注册回调，由宿主在实际事件到来时调用。`ui` 的 void 方法仍以普通 req 发送，宿主必须返回 res；失败转为插件 error 消息。心跳直接发送 `{type:'ping',n}`，运行时应答 pong。

编译后插件入口是单文件，不含包 import；资源通过插件绝对路径加载。字体来源和打包见 `plugins/_shared/fonts/README.md`。
