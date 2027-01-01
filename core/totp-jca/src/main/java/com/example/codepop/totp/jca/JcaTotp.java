package com.example.codepop.totp.jca;

import com.example.codepop.totp.HotpGenerator;
import com.example.codepop.totp.TotpGenerator;

/** Composition entry point for consumers using the standard JCA provider. */
public final class JcaTotp {
    private JcaTotp() {
    }

    public static TotpGenerator createGenerator() {
        return new TotpGenerator(createHotpGenerator());
    }

    public static HotpGenerator createHotpGenerator() {
        return new HotpGenerator(new JcaHmac());
    }
}
