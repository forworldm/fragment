# CodePop

Android TOTP 项目，包含验证码计算、账户分组与标签、搜索及 SQLite 持久化模块。
公共逻辑使用 Java 11，可在 JVM 上直接测试；Android 模块负责平台存储与密钥管理。

## 模块与文档

| 模块 | 职责 | 文档 |
| --- | --- | --- |
| `app` | Android 应用与模块装配 | — |
| `core:totp`、`core:totp-jca` | HOTP/TOTP 算法、时间步、Base32 解码及 JCA HMAC 适配 | [TOTP 核心](core/README.md) |
| `core:accounts` | 账户、分组、标签、稳定排序和搜索 | [账户与分类模型](core/accounts/README.md) |
| `storage:sqlite`、`storage:android` | SQLite 事务、模型映射、密钥加解密及 Android SQLite/Keystore 适配 | [账户持久化](storage/README.md) |
| `core:transfer` | CLI JSON、Google 迁移 URI 与 CodePop 专有格式的序列化和反序列化 | [格式编解码](core/transfer/README.md) |

模块单向依赖，核心模型不依赖持久化层：

```text
app → core:totp-jca → core:totp
app → core:accounts → core:totp
app → storage:android → storage:sqlite → core:accounts
app → core:transfer → core:accounts
```

## 构建

使用 Android Studio 打开项目，配置 Android SDK 和 Gradle JDK。
应用最低支持 Android API 24，编译 SDK 为 API 35。

在项目根目录构建调试 APK：

```powershell
.\gradlew.bat :app:assembleDebug
```

## 测试

运行核心与持久化的 JVM 测试，无需连接设备：

```powershell
.\gradlew.bat :core:totp:test :core:totp-jca:test :core:accounts:test :storage:sqlite:test :core:transfer:test
```

连接 Android 设备或启动模拟器后，运行平台兼容性及存储边界测试：

```powershell
.\gradlew.bat :app:connectedDebugAndroidTest :storage:android:connectedDebugAndroidTest
```
