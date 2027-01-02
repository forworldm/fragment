# CPBK v1 文件格式

本格式用于 CodePop 设备间无损迁移，与 SQLite schema 版本独立。所有多字节整数
均为大端；未标明无符号的整数使用二进制补码。无压缩、无尾随数据。

## 加密信封

| 偏移 | 长度 | 内容 |
| --- | --- | --- |
| 0 | 4 | ASCII `CPBK` |
| 4 | 2 | 无符号文件版本：1 |
| 6 | 1 | KDF ID：1 = PBKDF2-HMAC-SHA512 |
| 7 | 4 | 迭代次数，写入 220000；读取范围 220000–440000 |
| 11 | 16 | 随机 salt |
| 27 | 1 | Cipher ID：1 = AES-256-GCM |
| 28 | 2 | 无符号载荷 schema：1 |
| 30 | 12 | 随机 IV |
| 42 | 其余 | 密文及末尾 16 字节 GCM tag |

密码是有效 Unicode 字符序列，PBKDF2 使用其 UTF-8 表示，不进行 Unicode
归一化。编码与解码均使用标准 JCA `PBKDF2WithHmacSHA512`（需 Android API 26+），
输出 256 位密钥。
每次编码独立生成 salt 和 IV。头部完整的 42 字节作为 GCM AAD；修改其中任何
已支持字段的内容均不能通过认证。未知版本、未知算法或越界成本在 KDF 前拒绝。

## 解密载荷 schema 1

基础类型：

| 类型 | 编码 |
| --- | --- |
| `i32` / `i64` | 4 / 8 字节有符号整数 |
| `bool` | 单字节，仅 0、1 合法 |
| `uuid` | UUID 的 8 字节 most-significant bits，再接 8 字节 least-significant bits |
| `text` | `i32` UTF-8 字节长度，接严格 UTF-8；最大 65536 字节 |
| `blob` | `i32` 字节长度，接原始字节 |
| `list<T>` | `i32` 元素数量，依次编码 T；数量 0–10000 |

顶层按顺序编码：

1. `i64 exportedAtMs`
2. `list<Group> groups`
3. `list<Tag> tags`
4. `list<Account> accounts`

`Group` 按顺序为：

```text
uuid id, text name, i64 sortOrder, i64 createdAtMs, i64 updatedAtMs
```

`Tag` 按顺序为：

```text
uuid id, text name, i64 createdAtMs, i64 updatedAtMs
```

`Account` 按顺序为：

```text
uuid id, text issuer, text label, text note
bool hasGroup, [uuid groupId when hasGroup]
list<uuid> tagIds
text algorithm, i32 digits, i32 periodSeconds, i64 initialTimeSeconds
bool pinned, i64 sortOrder, i64 createdAtMs, i64 updatedAtMs
blob secret
```

算法文本仅 `SHA1`、`SHA256`、`SHA512`。账户密钥必须为 1–4096 字节。
时间、排序及其他模型约束沿用账户模块；允许更新时间早于创建时间。
分组与标签的名称键由模型推导，不写入文件。解码后必须验证重复 ID、
归一化名称冲突、重复标签关联及悬空引用，并拒绝任何多余字节。

集合使用传入模型的迭代顺序，不自动按名称、UUID 或展示顺序重新排序。
显示顺序仍由保存的元数据推导。
加密信封每次不同，不应以文件字节是否相同判断档案相同。

## Google 迁移线格式

用于互通的独立格式：标准 Base64 编码 protobuf，作为 percent-encoded `data`
参数放入 `otpauth-migration://offline?data=...`。支持 `offline` 与 `offline/`、
大小写不敏感的 scheme/host，忽略 `#fragment`；`data` 之外的未知 query 参数
报告 `UNSUPPORTED_FIELD`，重复 `data` 参数或缺少 `=` 的异常分段报错。

| Message | 字段 | 含义 |
| --- | --- | --- |
| `MigrationPayload` | 1，length-delimited，repeated | `OtpParameters` |
| | 2，varint | int32 version |
| | 3，varint | batch_size |
| | 4，varint | batch_index，从 0 开始 |
| | 5，varint | int32 batch_id |
| `OtpParameters` | 1，length-delimited | secret 原始字节 |
| | 2，length-delimited | UTF-8 name |
| | 3，length-delimited | UTF-8 issuer |
| | 4，varint | algorithm：0=未指定、1=SHA1、2=SHA256、3=SHA512、4=MD5 |
| | 5，varint | digits：1=6 位、2=8 位 |
| | 6，varint | OTP type：0=未指定、1=HOTP、2=TOTP |
| | 7，varint | int64 HOTP counter |

所有枚举均保留原始 int32 数值，表中映射仅说明协议含义，不限制枚举范围。
缺失标量按 protobuf 协议为 0，缺失字符串和密钥为空；不转换为 TOTP 默认参数。
version、批次数量、索引和 ID 原样保留，不校验业务范围、收集完整批次或合并条目。
一个 URI 只表示一个 payload，编码不自动拆分或生成批次 ID。

当前 DTO 仅支持表中字段。未知字段报告 UNSUPPORTED_FIELD；已知非 repeated 字段
重复、字段类型错误、非法 UTF-8、越界 int32 及溢出 varint 都拒绝。
不接受废弃 protobuf group 编码。
