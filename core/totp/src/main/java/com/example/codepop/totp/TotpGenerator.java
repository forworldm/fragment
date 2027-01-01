package com.example.codepop.totp;

import java.time.Instant;
import java.util.Objects;

/** RFC 6238 time-step calculation. The caller owns the clock. */
public final class TotpGenerator {
    private final HotpGenerator hotp;

    public TotpGenerator(HotpGenerator hotp) {
        this.hotp = Objects.requireNonNull(hotp, "hotp");
    }

    public TotpCode generate(byte[] secret, Instant time) {
        return generate(secret, time, TotpParameters.DEFAULT);
    }

    public TotpCode generate(byte[] secret, Instant time, TotpParameters parameters) {
        return generateForStep(secret, TotpTimeStep.at(time, parameters));
    }

    /** Generates only when requested; callers can reuse a code during its step. */
    public TotpCode generateForStep(byte[] secret, TotpTimeStep step) {
        Objects.requireNonNull(step, "step");
        TotpParameters parameters = step.getParameters();
        String code = hotp.generate(secret, step.getCounter(),
                parameters.getAlgorithm(), parameters.getDigits());
        return new TotpCode(code, step);
    }
}
