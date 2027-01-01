# 账户与分类模型

用于管理 TOTP 账户元数据、分组、标签和搜索条件。模块为 Java 11 库，
单向依赖 `core:totp`，不依赖 Android、数据库或密钥存储。

```text
app → core:accounts → core:totp
```

## 数据结构

| 类型 | 内容 |
| --- | --- |
| `TotpAccount` | UUID、发行方、账号标识、备注、分组 ID、标签 ID 集合、TOTP 参数、置顶、排序、创建及更新时间 |
| `AccountGroup` | UUID、名称、排序、创建及更新时间；扁平主分类 |
| `AccountTag` | UUID、名称、创建及更新时间；可跨分组复用 |
| `GroupFilter` | 全部、未分组或指定分组 |
| `AccountQuery` | 关键词、分组、标签交集/并集、仅置顶及排序 |
| `AccountCatalog` | 完整元数据快照，校验关联关系并提供分类排序、计数和搜索 |

每个账户属于 0 或 1 个分组，并可关联任意多个标签。`groupId == null` 表示
未分组；“全部账户”是查询条件，不是分组。名称修改不改变 UUID 或关联关系。
分组与标签在各自命名空间内按归一化名称唯一，账户名称允许重复。

所有模型不可变，集合采取防御性复制。账户对象不包含原始密钥、密文或当前验证码；
列表、分类和搜索只处理元数据。密钥存储按账户 ID 单独关联。

## 创建与查询

```java
import com.example.codepop.accounts.*;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
AccountGroup work = new AccountGroup(UUID.randomUUID(), "工作", 0, now, now);
AccountTag prod = new AccountTag(UUID.randomUUID(), "生产", now, now);
TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "alice@example.com", now)
        .issuer("AWS")
        .groupId(work.getId())
        .tagIds(Collections.singleton(prod.getId()))
        .pinned(true)
        .build();

AccountCatalog catalog = new AccountCatalog(Collections.singleton(account),
        Collections.singleton(work), Collections.singleton(prod));
AccountQuery query = AccountQuery.builder()
        .keyword("aws 生产")
        .group(GroupFilter.inGroup(work.getId()))
        .tags(Collections.singleton(prod.getId()), AccountQuery.TagMatch.ALL)
        .build();
List<TotpAccount> results = catalog.search(query);
```

修改账户可用 `account.toBuilder()`，调用方显式设置 `updatedAt`。UUID 和时间
由调用方提供，构造器不读取系统时间。元数据时间要求可无损表示为 Unix 毫秒，
TOTP 的 T0 则沿用 `TotpParameters` 的 Unix 整数秒语义。

## 分类顺序与计数

分类列表和账户标签使用模块定义的稳定顺序，不依赖构造参数或数据库返回顺序：

| 方法 | 结果 |
| --- | --- |
| `getOrderedGroups()` | 按 `sortOrder → nameKey → UUID` 升序排列的全部分组，包含空分组 |
| `getOrderedTags()` | 按 `nameKey → UUID` 升序排列的全部标签，包含未使用标签 |
| `getAccountTags(accountId)` | 按全局标签相同规则排列的账户标签，用于列表内 chips |
| `countAccounts(groupFilter)` | 全部账户、未分组或指定分组的账户数 |
| `countAccountsWithTag(tagId)` | 关联指定标签的账户数，每个账户只计一次 |

名称键按 Java 字符串自然顺序比较，UUID 按规范文本比较，不采用设备语言的排序规则。
相同元数据在每次构建快照时产生相同顺序；调整分组 `sortOrder` 或标签改名会按规则
改变对应顺序。标签采用名称排序，不提供独立的手动顺序。

上述列表均不可修改。`getAccountTags` 对已知账户无标签时返回空列表，
对未知账户 ID 抛出 `IllegalArgumentException`。计数针对完整快照，
不受关键词、置顶或其他筛选条件影响；空分类或未知分类 ID 的计数为零。

`getGroups()`、`getTags()` 用于按 ID 查找，Map 遍历顺序不作为展示契约；
`TotpAccount.getTagIds()` 仅表示关联集合，其迭代顺序也不作为展示顺序。

## 搜索语义

- 关键词以 Unicode 空白分词，所有词都必须命中；每个词可分别命中发行方、
  账号标识、备注、所属分组名或任一标签名，采用字段内子串匹配。
- 归一化规则为 NFKC、`Locale.ROOT` 小写及空白折叠，支持中文子串和全角输入；
  不提供拼音、去音调或完整 Unicode case folding。
- 多个条件之间取交集。标签 `ALL` 要求全部命中，`ANY` 要求至少一个；
  空标签集合在两种模式下均表示不限制。默认是 `ALL`。
- 未知分组 ID 无结果。未知标签 ID 对应空集合，仍按 ALL/ANY 的集合语义处理。
- 所有排序均先置顶，再按手动顺序、发行方、账号标识或创建时间倒序排列；
  相同值按归一化发行方、账号标识、规范 UUID 字符串依次确定顺序。
- 发行方和账号标识按归一化字符串升序比较；空发行方排在非空发行方之前，
  不回退到账号标识。关键词仅筛选匹配结果，不改变所选排序或隐式增加相关性权重。
- `sortOrder` 是全局有符号 long 排序值，分组筛选保留其相对顺序，允许重复；
  不表达各分组独立的自定义排序。

`AccountCatalog` 只接受完整快照，拒绝重复 ID、重名分组/标签和悬空关联。
分组/标签索引及归一化搜索字段在构造时生成，查询不访问数据库或密钥。
账户、分类或名称编辑后应构建新快照；旧快照仍保留旧数据。

## 持久化与测试

字段映射、关联约束和删除规则见 [PERSISTENCE.md](PERSISTENCE.md)。

```powershell
.\gradlew.bat :core:accounts:test
```
