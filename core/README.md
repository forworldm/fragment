# TOTP 核心模块

账户、分组、标签及搜索模型见 [accounts/README.md](accounts/README.md)。

提供 RFC 4226 HOTP、RFC 6238 TOTP 和 Base32 密钥解码，支持 SHA-1、SHA-256、
SHA-512 及 6–8 位验证码。

## 模块结构

```text
app → core:totp-jca → core:totp
```

| 模块 | 职责 |
| --- | --- |
| `core:totp` | 参数与结果模型、时间步计算、HOTP/TOTP 算法、Base32 解码及 HMAC 接口 |
| `core:totp-jca` | 基于 `javax.crypto.Mac` 的 HMAC 实现及生成器装配 |

核心层使用 Java 11，不依赖 Android 或系统时钟。应用负责提供时间与密钥。
自定义加密实现可实现 `Hmac` 接口，通过 `HotpGenerator` 和 `TotpGenerator` 组装。

## 接入

在调用模块中添加依赖：

```groovy
dependencies {
    implementation project(':core:totp-jca')
}
```

`totp-jca` 通过 `api` 暴露核心类型。本项目的 `app` 支持 minSdk 24，
并通过 core library desugaring 使用 `java.time`。

## 生成 TOTP

```java
import com.example.codepop.totp.Base32;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.TotpGenerator;
import com.example.codepop.totp.jca.JcaTotp;
import java.time.Instant;
import java.util.Arrays;

TotpGenerator generator = JcaTotp.createGenerator();
byte[] secret = Base32.decode(base32Secret);
try {
    TotpCode code = generator.generate(secret, Instant.now());
    String value = code.getValue();
} finally {
    Arrays.fill(secret, (byte) 0);
}
```

默认参数为 SHA-1、6 位、30 秒周期、T0 为 Unix 纪元。自定义参数使用
`TotpParameters.of(algorithm, digits, periodSeconds)`，作为 `generate` 的第三个参数传入。
指定 T0 时使用完整构造函数，T0 必须是非负 Unix 整数秒，生成时间不能早于 T0。

时间输入使用 `Instant`。Unix 秒通过 `Instant.ofEpochSecond(seconds)` 转换，
毫秒通过 `Instant.ofEpochMilli(millis)` 转换。验证码以字符串返回，保留前导零。

## 倒计时与时间步

UI 在每次定时回调中读取当前时间，更新倒计时，并在有效区间外重新生成验证码：

```java
import com.example.codepop.totp.TotpParameters;
import java.time.Duration;

Instant now = Instant.now();
if (current == null || !current.getTimeStep().isValidAt(now)) {
    current = generator.generate(secret, now, parameters);
}
Duration remaining = current.getTimeStep().remainingAt(now);
long remainingSeconds = remaining.getSeconds() + (remaining.getNano() == 0 ? 0 : 1);
double progress = (double) remaining.toNanos()
        / Duration.ofSeconds(parameters.getPeriodSeconds()).toNanos();
```

`current` 是按账户保存的验证码，`parameters` 是该账户的配置；更换密钥或配置时
应清空 `current`。`secret` 必须在同步生成期间可用；其余刷新只查询有效区间。
定时回调、页面恢复时的立即刷新由 UI 层调度，核心模块不启动定时器。

时间步保存 counter、周期及有效起止 Unix 秒，有效区间为左闭右开。
`remainingAt(now)` 根据传入时间计算纳秒精度的剩余时长，过期后为零，
早于区间起点时为完整周期。`isValidAt(now)` 同时检查起止边界，
可在暂停恢复、跨越多个周期或时钟向后调整后选择正确的验证码。

`TotpTimeStep.at(time, parameters)` 和倒计时查询不执行 HMAC。
`generator.generateForStep(secret, step)` 可用于按指定时间步生成验证码。

## HOTP

`JcaTotp.createHotpGenerator()` 创建 HOTP 生成器。调用
`generate(secret, counter, algorithm, digits)` 按指定 counter 生成验证码；
counter 范围为 0 到 `Long.MAX_VALUE`。

## 密钥与线程约定

- Base32 解码接受 ASCII 大小写及省略填充，拒绝空输入、空白、非法字符、
  错误填充和非零尾部填充位。用户输入的分隔符应在调用前处理。
- 接口接收原始 `byte[]` 密钥，不接受 Android Keystore 的不透明密钥句柄。
  调用方负责密钥生命周期，在所有同步计算结束后清理数组；JCA 内部可能持有副本。
- 生成器和默认 JCA 实现可跨线程共享，计算期间不得修改传入的密钥数组。

## 测试与构建

在项目根目录执行核心单元测试：

```powershell
.\gradlew.bat :core:totp:test :core:totp-jca:test
```

测试覆盖 RFC 标准向量、时间边界、亚秒倒计时、参数校验、值语义及并发调用。

构建应用和 Android 测试 APK：

```powershell
.\gradlew.bat :app:assembleDebug :app:assembleDebugAndroidTest
```

连接设备或启动模拟器后，执行 Android 兼容测试：

```powershell
.\gradlew.bat :app:connectedDebugAndroidTest
```
