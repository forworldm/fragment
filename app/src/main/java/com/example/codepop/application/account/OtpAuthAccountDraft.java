package com.example.codepop.application.account;

import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.transfer.OtpAuthUri;
import com.example.codepop.transfer.OtpAuthUriCodec;

import java.time.Instant;
import java.util.Arrays;
import java.util.Locale;

/** Adapts a platform Key URI to an editable account, applying Key URI defaults. */
public final class OtpAuthAccountDraft implements AutoCloseable {
    public enum Problem { TYPE, EMPTY_SECRET, ALGORITHM, DIGITS, PERIOD }

    public static final class Unsupported extends RuntimeException {
        public final Problem problem;
        public final String value;

        Unsupported(Problem problem, Object value) {
            super("Unsupported account parameter: " + problem);
            this.problem = problem;
            this.value = String.valueOf(value);
        }
    }

    public final String issuer;
    public final String label;
    public final TotpParameters parameters;
    public final boolean usedDefaults;
    private final byte[] secret;
    private boolean closed;

    private OtpAuthAccountDraft(OtpAuthUri parsed, TotpParameters parameters) {
        issuer = parsed.getIssuer();
        label = parsed.getLabel();
        this.parameters = parameters;
        usedDefaults = parsed.getAlgorithm() == null || parsed.getAlgorithm().trim().isEmpty()
                || parsed.getDigits() == null || parsed.getPeriodSeconds() == null;
        secret = parsed.copySecret();
    }

    public static OtpAuthAccountDraft decode(String uri) {
        try (OtpAuthUri parsed = new OtpAuthUriCodec().decode(uri)) {
            if (!"totp".equals(parsed.getType())) {
                throw new Unsupported(Problem.TYPE, parsed.getType());
            }
            OtpAlgorithm algorithm = algorithm(parsed.getAlgorithm());
            int digits = parsed.getDigits() == null ? 6 : parsed.getDigits();
            int period = parsed.getPeriodSeconds() == null ? 30 : parsed.getPeriodSeconds();
            if (digits < 6 || digits > 8) {
                throw new Unsupported(Problem.DIGITS, digits);
            }
            if (period <= 0) {
                throw new Unsupported(Problem.PERIOD, period);
            }

            OtpAuthAccountDraft draft = new OtpAuthAccountDraft(parsed,
                    new TotpParameters(algorithm, digits, period, Instant.EPOCH));
            if (draft.secret.length == 0) {
                draft.close();
                throw new Unsupported(Problem.EMPTY_SECRET, "");
            }
            return draft;
        }
    }

    private static OtpAlgorithm algorithm(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return OtpAlgorithm.SHA1;
        }
        switch (raw.trim().toUpperCase(Locale.ROOT)) {
            case "SHA1":
            case "SHA-1":
                return OtpAlgorithm.SHA1;
            case "SHA256":
            case "SHA-256":
                return OtpAlgorithm.SHA256;
            case "SHA512":
            case "SHA-512":
                return OtpAlgorithm.SHA512;
            default:
                throw new Unsupported(Problem.ALGORITHM, raw);
        }
    }

    public byte[] copySecret() {
        if (closed) {
            throw new IllegalStateException("Account draft is closed");
        }
        return secret.clone();
    }

    @Override
    public void close() {
        Arrays.fill(secret, (byte) 0);
        closed = true;
    }
}
