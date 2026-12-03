CREATE TABLE settings(scope TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(scope,key));
CREATE TABLE app_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE plugins(id TEXT PRIMARY KEY,version TEXT NOT NULL,source TEXT NOT NULL CHECK(source IN ('builtin','user')),enabled INTEGER NOT NULL,installed_at TEXT NOT NULL);
CREATE TABLE plugin_storage(plugin_id TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(plugin_id,key));
