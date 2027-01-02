# 格式编解码

纯 Java 11 模块，提供 CLI JSON、Google `otpauth-migration://` URI 和 CodePop
专有格式的序列化与反序列化。

| 编解码器 | 传输模型 | 格式 |
| --- | --- | --- |
| `TotpCliJsonCodec` | `TotpCliDocument` / `TotpCliEntry` | CLI JSON 数组 |
| `GoogleMigrationCodec` | `GoogleMigrationPayload` / `GoogleOtpParameters` | 单条 Google 迁移 URI |
| `BackupCodec` | `TransferArchive` / `BackupDocument` | 密码加密的 CPBK v1 |

## CLI JSON

```java
TotpCliJsonCodec codec = new TotpCliJsonCodec();
try (TotpCliDocument document = codec.decode(inputStream)) {
    List<TotpCliEntry> entries = document.getEntries();
    byte[] encoded = codec.encode(document);
}
```

每项包含必填字符串 `name`、Base32 `secret`，以及可选的 `issuer`、`algorithm`、
`digits`、`period_sec`。密钥解码为字节；名称、发行方、算法文本和条目顺序原样保留，
重复条目不会去重。数值使用 `Long`，不限制为当前 TOTP 模型支持的业务范围。
缺失或显式 null 的可选字段均表示未指定，编码时省略，不补 SHA1、6 位或 30 秒。

编码使用大写、无填充 Base32；不保证与源 JSON 逐字节相同。字段类型错误、重复字段、
无效 Base32、非法 UTF-8、超出有符号 64 位范围或非整数的数值均报错。未知字段报告
`UNSUPPORTED_FIELD`。空名称、空密钥及未知算法可表示，
是否能创建账户由调用层判断。

## Google 迁移 URI

```java
GoogleMigrationCodec codec = new GoogleMigrationCodec();
try (GoogleMigrationPayload payload = codec.decode(uri)) {
    List<GoogleOtpParameters> entries = payload.getEntries();
    String encoded = codec.encode(payload);
}
```

每次调用对应一个 URI 和一份 protobuf 消息。`version`、`batchSize`、`batchIndex`、
`batchId` 由调用方明确提供，并按数值往返；不收集、检查完整批次、排序、去重或
自动拆分。扫描多个二维码和组织批次属于调用层。

条目保留原始密钥、名称、发行方、algorithm/digits/type 的整数值及 HOTP counter。
HOTP、未知枚举和空密钥不会被跳过。protobuf 缺失字段使用协议规定的零值或空值，
不会把枚举 0 转成 SHA1、6 位或 TOTP，也不会把 batchSize 0 改成 1。
Google 格式没有分组、标签、UUID、备注、周期或 T0 字段；如何从账户数据构造这些
格式字段，应由用户确认后的调用层决定。

支持 `offline` 与 `offline/`、大小写不敏感的 scheme/host、URI fragment，以及
标准 Base64 的 percent-decoding；未转义的 `+` 保持原义。不解析多行 URI 文档。
畸形 protobuf、已知标量重复和错误 wire type 报错；未知字段报告
`UNSUPPORTED_FIELD`。具体线格式见 [FORMAT.md](FORMAT.md)。

## CodePop 专有格式

```java
byte[] encoded = new BackupCodec().encode(archive, password, documentTime);
try (BackupDocument document = new BackupCodec().decode(encoded, password)) {
    TransferArchive decoded = document.getArchive();
}
```

`TransferArchive` 接收调用方提供的 `AccountCatalog` 和 UUID 到原始密钥的映射。
它保存账户、分组、标签、引用、UUID、排序、时间、完整 TOTP 配置及密钥；不查询或
筛选任何数据。文档时间也由调用方提供。集合使用调用方提供的顺序，展示顺序仍由
账户模型保存的排序字段决定。解码验证账户模型及引用完整性，不生成或改写身份。

CPBK v1 使用 JCA PBKDF2-HMAC-SHA1（130 万次、16 字节随机 salt、256 位密钥）
和 AES-256-GCM（12 字节随机 IV、128 位认证标签），文件头整体作为 AAD。格式
独立于设备 Keystore。密码错误与认证失败
统一报告 `AUTHENTICATION_FAILED`。完整布局及成本上限见 [FORMAT.md](FORMAT.md)。

## 调用约定

账户选择、字段映射、参数补全、分组与标签编辑、UUID 和时间生成、冲突处理、
批次管理、文件访问以及数据库操作均由 UI 确认后的调用层负责。

输入和输出最大 4 MiB，条目、分组及标签各最多 10000 个，密钥最大 4096 字节，
文本字段最大 64 KiB。超限会报错，不返回截断结果。解析失败不返回部分文档，
异常只包含结构化原因与可选位置，不保留可能泄露源文本的解析异常。

`byte[]` 输入由调用方持有，不会被修改；流由调用方关闭。文档拥有条目和密钥的
独立副本，使用后应 `close()`；`copySecret()` 返回的副本也由调用方清理。
密码数组不会被修改，应由调用方清理。编解码器清理自身持有的中间字节缓冲，
但 JVM、JCA 和 JSON/URI 字符串可能保留副本，不能保证进程内所有副本均被擦除。

## 测试

```powershell
.\gradlew.bat :core:transfer:test
```
