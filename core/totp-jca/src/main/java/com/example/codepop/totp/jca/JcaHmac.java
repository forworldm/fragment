package com.example.codepop.totp.jca;

import com.example.codepop.totp.Hmac;
import com.example.codepop.totp.OtpAlgorithm;

import java.security.GeneralSecurityException;
import java.util.Objects;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** JCA adapter. Each call owns its Mac instance so generators can be shared. */
public final class JcaHmac implements Hmac {
    @Override
    public byte[] compute(OtpAlgorithm algorithm, byte[] secret, byte[] message) {
        Objects.requireNonNull(algorithm, "algorithm");
        Objects.requireNonNull(secret, "secret");
        Objects.requireNonNull(message, "message");
        if (secret.length == 0) {
            throw new IllegalArgumentException("secret must not be empty");
        }
        String name;
        switch (algorithm) {
            case SHA1: name = "HmacSHA1"; break;
            case SHA256: name = "HmacSHA256"; break;
            case SHA512: name = "HmacSHA512"; break;
            default: throw new IllegalArgumentException("Unsupported algorithm");
        }
        try {
            Mac mac = Mac.getInstance(name);
            mac.init(new SecretKeySpec(secret, name));
            return mac.doFinal(message);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Unable to compute HMAC with " + name, e);
        }
    }
}
