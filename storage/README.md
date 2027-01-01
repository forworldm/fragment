# 账户持久化

保存 TOTP 账户、分组、标签、关联关系及加密密钥，提供同步事务和完整元数据快照。
数据库操作不依赖 UI、异步框架或系统时钟。

```text
app → storage:android → storage:sqlite → core:accounts → core:totp
```

| 模块 | 职责 |
| --- | --- |
| `storage:sqlite` | Java 11；表结构、模型映射、读写事务、密钥加解密及数据库接口 |
| `storage:android` | Android SQLite 连接、游标和 Keystore 密钥提供器；minSdk 24 |

`storage:sqlite` 的生产代码不引用 Android 或 JDBC。JVM 集成测试通过仅在测试中
使用的 SQLite JDBC 驱动执行真实 SQL，与 Android 共用表结构、映射及事务编排代码。

## Android 接入

应用依赖 `project(':storage:android')`，并启用 core library desugaring。
在工作线程打开、读写及关闭存储；由应用持有实例并管理生命周期。

```java
import com.example.codepop.accounts.*;
import com.example.codepop.storage.PreparedSecret;
import com.example.codepop.storage.SqliteAccountStore;
import com.example.codepop.storage.android.AndroidAccountStorage;
import com.example.codepop.totp.Base32;
import java.time.Instant;
import java.util.Arrays;
import java.util.Collections;
import java.util.UUID;

try (AndroidAccountStorage storage = AndroidAccountStorage.open(context)) {
    SqliteAccountStore store = storage.getStore();
    Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
    AccountGroup group = new AccountGroup(UUID.randomUUID(), "工作", 0, now, now);
    AccountTag tag = new AccountTag(UUID.randomUUID(), "生产", now, now);
    TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "alice@example.com", now)
            .issuer("AWS").groupId(group.getId())
            .tagIds(Collections.singleton(tag.getId())).build();
    byte[] secret = Base32.decode(base32Secret);
    PreparedSecret prepared;
    try {
        prepared = store.prepareSecret(account.getId(), secret);
    } finally {
        Arrays.fill(secret, (byte) 0);
    }
    store.write(writer -> {
        writer.createGroup(group);
        writer.createTag(tag);
        writer.createAccount(account, prepared);
    });
    AccountCatalog catalog = store.loadCatalog();
}
```

`loadCatalog()` 在同一事务中读取完整元数据，返回不可变的 `AccountCatalog`。
其查询不读取密钥表、不触发解密。分类排序、搜索及数量查询沿用
[账户模块](../core/accounts/README.md)的契约。写入后重新加载即可获得新快照，
旧快照保持不变。订阅变更与刷新 UI 由调用层负责。

## 写入与事务

`store.write(writer -> { ... })` 将回调中的所有修改作为一个事务提交。

| 操作 | 行为 |
| --- | --- |
| `createGroup` / `createTag` | 插入新分类，重复 ID 或归一化名称失败 |
| `updateGroup` / `updateTag` | 按 ID 更新分类，保留账户关联 |
| `deleteGroup` | 删除分组并将其账户设为未分组，保留账户、标签和密钥 |
| `deleteTag` | 删除标签及对应关联，保留账户和密钥 |
| `createAccount(account, prepared)` | 原子插入元数据、全部标签关联和已准备的加密密钥 |
| `updateAccount(account)` | 更新元数据并替换全部标签关联，保留密钥 |
| `replaceSecret(accountId, prepared)` | 原子替换已准备的密钥，也可修复既有账户缺失的密钥记录 |
| `deleteAccount` | 原子删除账户、其标签关联及密钥记录 |

批量移动、排序或编辑可在同一回调中多次调用更新方法。所有更新使用显式模型值，
不会自动生成 UUID 或更新时间。更新不存在的记录抛出原因是 `NOT_FOUND` 的 `StorageException`；
删除不存在的记录为幂等操作。账户同名合法，不按 `issuer + label` 合并。

任一写入失败都会回滚整个事务，即使调用方捕获了该次操作的异常也不能提交剩余
修改。数据库连接串行执行回调，拒绝嵌套事务；`AccountWriter` 和 `SqlSession`
只在所属回调及线程内有效，不能缓存到回调之外使用。回调应同步执行，避免等待
另一个需要同一存储实例的任务。

密钥通过 `store.prepareSecret(accountId, rawSecret)` 在 `write` 回调之前加密。
`PreparedSecret` 是不可变的密文载荷，仅供准备它的同一存储实例及账户使用，
不暴露原始密钥或任意密文写入入口。在 `write` 回调中调用 `prepareSecret` 会被拒绝。
批量写入可先准备全部载荷，再一次提交；数据库写事务内不访问密码提供器。
准备阶段不修改数据库，但密码提供器可能已创建平台 AES 密钥，其生命周期独立于
SQLite 事务；准备或提交失败不会自动删除平台 AES 密钥。

## 存储错误

`StorageException.getReason()` 提供稳定原因，调用层无需匹配异常消息或驱动类型：

| 原因 | 含义 |
| --- | --- |
| `DUPLICATE_ID` | 创建记录的 ID 已存在 |
| `DUPLICATE_NAME` | 创建或更新分类时归一化名称与另一记录冲突 |
| `NOT_FOUND` | 更新的记录不存在 |
| `INVALID_REFERENCE` | 账户引用的分组或标签不存在 |
| `CONSTRAINT_VIOLATION` | 数据库约束失败，无法进一步确定业务冲突 |
| `DATABASE_BUSY` | 数据库或表正忙 |
| `STORAGE_FULL` | 数据库空间不足 |
| `CORRUPT_DATABASE` | 数据库损坏或文件不是有效数据库 |
| `INVALID_DATA` | 读取的数据不符合模型或映射契约 |
| `UNSUPPORTED_SCHEMA` | 无法处理的数据库版本或未初始化的非空数据库 |
| `TRANSACTION_ABORTED` | 回调捕获了操作失败，事务仍必须回滚 |
| `DATABASE_ERROR` | 其他数据库错误 |

业务冲突在同一写事务内检查，数据库约束仍作为最终保障。底层数据库异常保留为
`cause`；错误分类不依赖其消息文本。用户提示和本地化由调用层根据原因生成。

## 密钥存储

Android 数据库位于应用的 `getNoBackupFilesDir()` 下，文件名为
`codepop-accounts.db`。账户密钥在独立的 `account_secrets` 表中按 UUID 关联。
仅密钥字段加密，账户名称、备注、分组和标签仍是普通 SQLite 元数据。

默认使用 AES-256-GCM；每次加密由密码提供器生成新的 12 字节 IV，认证标签为
128 位。版本 1 密文格式为 `version(1) | IV(12) | ciphertext-and-tag`，并使用
含账户 UUID 的附加认证数据绑定所属账户。密文不能作为另一账户的密钥使用。
Android AES 密钥由 Keystore 管理，别名为 `<packageName>.accounts.v1`。
读取不存在的密钥不会创建替代密钥。

`store.loadSecret(accountId)` 按需解密，返回由调用方拥有的原始字节数组，使用完
应清零。持久化接口不修改调用方传入的数组，调用期间调用方也不应并发修改它们。

`SecretAccessException.getReason()` 区分以下单账户错误：

| 原因 | 含义 |
| --- | --- |
| `ACCOUNT_NOT_FOUND` | 账户不存在 |
| `MISSING_SECRET` | 账户存在，但密钥记录缺失 |
| `KEY_UNAVAILABLE` | 加密密钥不可用或无法执行密钥操作 |
| `INVALID_CIPHERTEXT` | 密文版本、格式或认证校验失败 |

这些错误不会阻止加载元数据。元数据本身损坏或数据库操作失败则抛出
`StorageException`，不会将损坏数据静默转换为默认账户。

## 表结构与版本

当前 schema 版本为 1，表结构由 `SqliteSchema` 定义：

| 表 | 内容 |
| --- | --- |
| `account_groups` | 分组元数据及名称唯一键 |
| `account_tags` | 标签元数据及名称唯一键 |
| `totp_accounts` | 账户元数据和完整 TOTP 配置 |
| `account_tag_links` | 账户、标签联合主键及双向索引 |
| `account_secrets` | 账户 ID 主键与加密密钥 BLOB |

字段单位、分类顺序和删除约定见[持久化契约](../core/accounts/PERSISTENCE.md)。
数据库启用外键，并校验算法、位数、周期、T0 和置顶标记等字段。
Unicode 名称归一化和全空白校验由模型及读取映射执行，不在 SQL 中复制另一套规则。

空库在事务中创建表和索引；未知版本或无版本的非空数据库会被拒绝，不会自动删库
重建。Android 检测到数据库损坏时同样报告错误并保留文件。读取时校验保存的
`name_key` 与当前归一化规则一致；不一致时报告迁移错误，不自动重算或吞掉冲突。

## 测试

在项目根目录运行 JVM 测试，无需连接设备：

```powershell
.\gradlew.bat :storage:sqlite:test
```

测试覆盖实际文件关闭重开、模型字段往返、排序、名称唯一约束、外键级联、
批量写入、失败回滚、事务生命周期、密钥加解密与单账户异常。

Android 边界测试需要设备或模拟器，验证平台 SQLite 与 Keystore：

```powershell
.\gradlew.bat :storage:android:connectedDebugAndroidTest
```
