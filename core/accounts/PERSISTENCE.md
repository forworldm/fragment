# 持久化契约

本模块定义元数据及查询语义。数据库实体、事务、密钥存储和迁移在外层存储模块实现。
当前 SQLite 实现及接入方式见 [storage/README.md](../../storage/README.md)。

## 字段映射

| 表 | 字段 |
| --- | --- |
| `account_groups` | `id` 主键、`name`、`name_key` 唯一、`sort_order`、`created_at_ms`、`updated_at_ms` |
| `account_tags` | `id` 主键、`name`、`name_key` 唯一、`created_at_ms`、`updated_at_ms` |
| `totp_accounts` | `id` 主键、`issuer`、`label`、`note`、可空 `group_id`、`algorithm`、`digits`、`period_seconds`、`initial_time_seconds`、`pinned`、`sort_order`、`created_at_ms`、`updated_at_ms` |
| `account_tag_links` | `account_id`、`tag_id` 组成联合主键 |

- UUID 以 `UUID.toString()` 的规范文本存储，导入时解析为 UUID；ID 不由名称派生。
- `algorithm` 使用显式文本值 `SHA1`、`SHA256`、`SHA512`，不存枚举 ordinal。
- 元数据时间保存有符号 Unix 毫秒，与模型精度一致；不把 T0 的秒混为毫秒。
  `updatedAt` 是显式元数据，不是并发版本或可靠的单调时钟，不据此覆盖冲突写入。
- `name_key` 由 `SearchText.normalize` 生成，数据库用二进制比较执行唯一约束。
  模型只接收原始名称，不能由调用者分别传入互不一致的名称和唯一键。
- 账户同名合法，`issuer + label` 不唯一。不同环境或不同密钥可以共享同一显示名称。
- 账户表不含标签 CSV/JSON。模型的 ID 集合映射为关联表，便于索引和关系约束。
- `TotpParameters` 的全部配置均需持久化；不以软件默认值代替读取已有记录。

## 分类顺序

分组的手动顺序由 `account_groups.sort_order` 保存，相同值按 `nameKey`、
规范 UUID 文本依次排序。标签筛选栏与账户内 chips 统一按 `nameKey → UUID`
排列，账户标签关联表仅保存成员关系，不需要额外顺序字段。标签改名后按新名称排序。

加载完整元数据后，使用 `AccountCatalog.getOrderedGroups()`、`getOrderedTags()`
和 `getAccountTags(accountId)` 获取展示顺序。数据库行、关联行和 Map 的读取或遍历
顺序不属于展示契约；不能依赖主键、插入顺序或查询计划保持界面顺序。
如由数据库直接提供有序结果，应显式排序并验证与模块的字符串比较规则一致。

## 约束与事务

- `group_id` 外键指向分组，删除分组时设为 NULL，不删除账户。
- 关联表的两个外键分别指向账户与标签，删除任一端只级联清理对应关联行。
- 密钥记录与账户按同一 UUID 关联。创建、删除账户以及密钥替换应按存储能力
  保证原子性；列表查询不读取密钥内容。账户元数据仍可能敏感，分表本身不提供加密。
- 更新账户标签集合、移动分组、批量排序、名称与唯一键更新都应在事务中完成。
- 数据库还应复核 `digits` 在 6–8、周期为正、T0 非负、置顶为布尔值等约束，
  并启用外键检查。`AccountCatalog` 的校验不能替代写入端数据库约束。
- 更新归一化规则时需要迁移 name_key、重建唯一索引并处理冲突；不能直接
  在新版本里重算后忽略已有重名。展示名称应保留，不用归一化结果覆盖。

## 索引与搜索

- `account_groups(name_key)`、`account_tags(name_key)`：各自唯一索引。
- `totp_accounts(group_id, pinned DESC, sort_order)`：按分组筛选和浏览。
- `totp_accounts(pinned DESC, sort_order)`：全部账户的手动顺序。
- `account_tag_links(account_id, tag_id)`：联合主键；另建
  `(tag_id, account_id)` 索引以支持标签反查。

核心搜索使用元数据快照中的归一化字段，不持久化拼接了分类名称的 search_text。
这避免将分组或标签改名变为大量账户搜索字段更新。若引入持久化搜索索引，
必须同时定义改名、删除和事务更新规则，并保持与核心查询语义一致。

内存搜索为本阶段可验证的实现，不承诺固定内存占用或延迟。是否转为数据库搜索、
分页或 FTS，由实际设备、数据规模和查询测量决定；中文子串、多词跨字段匹配及
Unicode 归一化行为需要回归验证，不能仅更换索引类型。
