# store Spec

模块：`internal/store` · 架构：`docs/architecture.md` §SQLite

## 职责

打开应用数据库、执行迁移，并为 `settings`、`appstate`、`plugin` 提供键值表与插件注册表的读写。不向前端暴露绑定。

## 接口

```go
type DB struct{ /* *sql.DB，单连接 */ }

type OpenResult struct {
    DB         *DB
    Reset      bool   // 原数据库损坏并已重建
    BackupPath string // 损坏数据库备份路径；Reset 为 false 时为空
}

func Open(path string) (OpenResult, error) // 创建所在目录、预检版本、打开、设置 PRAGMA、执行迁移
func (db *DB) Close() error
func (db *DB) Tx(ctx context.Context, fn func(*sql.Tx) error) error

// 键值表：表名限于 settings、app_state、plugin_storage
type KV struct{ /* table, scopeColumn */ }
func (db *DB) KV(table string) *KV
func (kv *KV) Get(ctx context.Context, scope, key string) (json.RawMessage, bool, error)
func (kv *KV) All(ctx context.Context, scope string) (map[string]json.RawMessage, error)
func (kv *KV) Set(ctx context.Context, scope, key string, value json.RawMessage) error
func (kv *KV) Delete(ctx context.Context, scope, key string) error

// 插件注册表
type PluginRow struct {
    ID          string
    Version     string
    Source      string // "builtin" | "user"
    Origin      string // "builtin" | "folder" | "official" | "community" | "url"（docs/specs/core/plugin.md §来源）
    OriginRef   string
    Enabled     bool
    InstalledAt time.Time
}
func (db *DB) PluginList(ctx context.Context) ([]PluginRow, error) // 按 installed_at 升序，相同时间按 id 字典序，保证顺序确定
func (db *DB) PluginGet(ctx context.Context, id string) (PluginRow, bool, error)
func (db *DB) PluginUpsert(ctx context.Context, row PluginRow) error
func (db *DB) PluginDelete(ctx context.Context, id string) error
```

`app_state` 没有 scope 列，`KV` 对它忽略 `scope` 参数（传空字符串）。

## 表结构

迁移文件为 `internal/store/migrations/0001_init.sql` 与 `0002_plugin_origin.sql`（插件市场，MK-1）：

```sql
CREATE TABLE settings (
  scope TEXT NOT NULL,            -- 'core' 或插件 id
  key   TEXT NOT NULL,
  value TEXT NOT NULL,            -- JSON
  PRIMARY KEY (scope, key)
);
CREATE TABLE app_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL             -- JSON
);
CREATE TABLE plugins (
  id           TEXT PRIMARY KEY,
  version      TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('builtin', 'user')),
  enabled      INTEGER NOT NULL,  -- 0 / 1
  installed_at TEXT NOT NULL      -- RFC 3339
);
CREATE TABLE plugin_storage (
  plugin_id TEXT NOT NULL,
  key       TEXT NOT NULL,
  value     TEXT NOT NULL,        -- JSON
  PRIMARY KEY (plugin_id, key)
);

-- 0002_plugin_origin.sql
ALTER TABLE plugins ADD COLUMN origin TEXT NOT NULL DEFAULT 'folder'
  CHECK (origin IN ('builtin', 'folder', 'official', 'community', 'url'));
ALTER TABLE plugins ADD COLUMN origin_ref TEXT NOT NULL DEFAULT '';
UPDATE plugins SET origin = 'builtin' WHERE source = 'builtin';
```

## 行为

- PRAGMA：`journal_mode=WAL`、`synchronous=NORMAL`、`foreign_keys=ON`、`busy_timeout=5000`；`SetMaxOpenConns(1)`。
- 迁移：内嵌 `migrations/NNNN_<name>.sql`，按编号顺序执行 `PRAGMA user_version` 之后的文件，每个文件在一个事务中执行并更新 `user_version`。
- 打开后先在设置任何会写入的 PRAGMA 前做兼容性预检：读取 `user_version` 与 schema。版本高于程序已知的最大版本（用户运行了更旧的 Saffron）时返回 `invalid`，并在错误 `params` 中携带 `{reason: "newer_version"}`；`app` 提示「数据由更新版本的 Saffron 创建」后退出，不改动数据库或其 `-wal` / `-shm` 旁文件。
- 文件权限不足、路径不可写、数据库被其他进程占用或 I/O 错误不属于「损坏」：返回 `io`，不得改名重建。只有 SQLite 明确报告数据库格式损坏，或 `PRAGMA quick_check` 失败时，才按顺序处理（WAL 模式下可能有 `saffron.db-wal` 与 `saffron.db-shm` 旁文件）：
  1. 关闭全部连接（Windows 上必须先关闭句柄才能改名）。
  2. 把主库与存在的 `-wal`、`-shm` 一并改名为 `saffron.db.corrupt-<时间戳>`（旁文件加同样后缀）；任何一个改名失败都中止并返回 `io`，不继续在原位新建。
  3. 新建数据库并重新执行迁移；`OpenResult.Reset` 为 `true` 并给出 `BackupPath`，由 `app` 用通知告知用户设置与应用状态已重置。文章不受影响（NF-5）。
- 值一律为 JSON；`Set` 校验 `json.Valid`，不合法返回 `invalid`。
- 事务：`Tx` 的 `fn` 内只能使用传入的 `*sql.Tx`，不得再调用同一 `DB` 的 `KV`、注册表方法或嵌套 `Tx`——单连接下会等待事务占用的唯一连接而死锁。需要事务写入键值表的调用方在 `fn` 内直接写 SQL。

## 测试

- 空目录中 `Open` 创建数据库并执行全部迁移；再次 `Open` 不重复执行。
- `user_version` 高于已知版本时返回 `invalid` 且文件不变。
- 损坏的数据库连同 `-wal`、`-shm` 被改名保留并新建；旁文件改名失败时不新建。
- `KV` 的增、改、查、删与 `All`；非法 JSON 被拒绝。
- 注册表：`PluginUpsert` 插入与更新、`PluginList` 按 `installed_at` 排序、`PluginDelete`。
- 并发调用被串行化，不出现 `database is locked`。
