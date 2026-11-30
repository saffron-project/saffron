# history Spec

模块：`internal/history` · 需求：PH-1 ~ PH-3、PB-5、WP-4 · 界面：`docs/design.md` §C1

## 职责

读取与追加文章 front matter 中的发布记录。写入经 `document.UpdateFrontMatter` 完成（`docs/specs/core/document.md` §front matter 更新）。发布历史面板的界面属于 `shell`（`docs/specs/frontend/shell.md` §发布历史面板）。

## 记录格式

结构用户已确认（`docs/architecture.md` §文章文件）：

```yaml
saffron:
  publish:
    - platform: wordpress
      account: baba@baba.blog
      at: 2026-11-27T14:02:00+08:00
      url: https://baba.blog/2026/spring
      id: "123"
      status: 公开
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `platform` | 是 | 发布目标 id（`docs/specs/packages/plugin-api.md` §发布目标声明） |
| `account` | 是 | 发布插件给出的账号标识，同一平台内唯一；面板按原样显示 |
| `at` | 是 | 发布时间，RFC 3339，带本地时区 |
| `url` | 是 | 文章链接，`http` / `https` |
| `id` | 否 | 平台侧的文章标识，再次发布时用来更新原文章（WP-4） |
| `status` | 否 | 发布插件给出的状态文字，如「公开」「草稿」，面板显示在时间之后 |

`saffron` 下的其他字段保留给以后使用，本模块只读写 `publish`。

## 接口（绑定）

```go
type Record struct {
    Platform string `json:"platform"`
    Account  string `json:"account"`
    At       string `json:"at"`
    URL      string `json:"url"`
    ID       string `json:"id,omitempty"`
    Status   string `json:"status,omitempty"`
}

func (s *Service) List(path string) ([]Record, error) // 按 at 倒序
func (s *Service) Add(path string, r Record) error
```

不提供修改与删除（PH-3）。

## 行为

- 两个方法的 `path` 与 `document` 使用同一套校验（`docs/specs/core/document.md` §路径）；`history` 不单独解析路径。
- `List` 通过 `document.Read` 读取磁盘内容；`saffron.publish` 不存在时返回空列表；其中格式不对的条目跳过并记日志，不报错。
- `Add` 校验必填字段与格式，`at` 为空时取当前时间；不合法返回 `invalid`。
- `Add` 追加到 `saffron.publish` 末尾，`saffron` 或 `publish` 不存在时创建；`saffron` 存在但不是映射、或 `publish` 不是列表时返回 `invalid`，不覆盖用户内容。
- 写入对象由参数 `path` 决定，与编辑器当前打开哪篇文章无关（PH-1）。

## 测试

- 文章无 front matter、有 front matter 但无 `saffron`、已有记录三种情况下 `Add` 后内容正确，其他字段不变。
- `List` 倒序；跳过格式不对的条目。
- 文章被复制、移动后记录仍可读出（PH-1）。
- `saffron` 为字符串时 `Add` 返回 `invalid` 且文件不变。
