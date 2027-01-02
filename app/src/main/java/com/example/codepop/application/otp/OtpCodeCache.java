package com.example.codepop.application.otp;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.TotpParameters;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/** Process-local state. Unique load tokens prevent late completions from restoring invalidated entries. */
public final class OtpCodeCache {
    public static final class Failure {
        public final SecretAccessException.Reason reason;

        public Failure(SecretAccessException.Reason reason) {
            this.reason = reason;
        }

        public boolean canFix() {
            return reason == SecretAccessException.Reason.MISSING_SECRET
                    || reason == SecretAccessException.Reason.INVALID_CIPHERTEXT;
        }

        public boolean canRetry() {
            return reason == null || reason == SecretAccessException.Reason.KEY_UNAVAILABLE;
        }
    }

    private final Map<UUID, TotpCode> codes = new HashMap<>();
    private final Map<UUID, Failure> failures = new HashMap<>();
    private final Map<UUID, Long> inFlight = new HashMap<>();
    private final Map<UUID, TotpParameters> parameters = new HashMap<>();
    private long nextToken;

    public synchronized TotpCode getCode(UUID id) {
        return codes.get(id);
    }

    public synchronized Failure getFailure(UUID id) {
        return failures.get(id);
    }

    public synchronized long tryBeginLoad(UUID id) {
        if (inFlight.containsKey(id) || failures.containsKey(id)) {
            return -1L;
        }

        long token = nextToken++;
        inFlight.put(id, token);
        return token;
    }

    public synchronized void completeLoad(UUID id, long token, TotpCode code) {
        if (!Long.valueOf(token).equals(inFlight.get(id))) {
            return;
        }

        inFlight.remove(id);
        failures.remove(id);
        codes.put(id, code);
    }

    public synchronized void failLoad(UUID id, long token, SecretAccessException.Reason reason) {
        if (!Long.valueOf(token).equals(inFlight.get(id))) {
            return;
        }

        inFlight.remove(id);
        codes.remove(id);
        failures.put(id, new Failure(reason));
    }

    public synchronized void invalidate(UUID id) {
        inFlight.remove(id);
        codes.remove(id);
        failures.remove(id);
    }

    /** Retry transient failures on an explicit retry or a foreground transition, never every timer tick. */
    public synchronized void retryTransientFailures() {
        failures.entrySet().removeIf(entry -> entry.getValue().canRetry());
    }

    /** Owns the previous parameter snapshot independently of any Activity lifecycle. */
    public synchronized void syncWithCatalog(AccountCatalog current) {
        codes.keySet().retainAll(current.getAccounts().keySet());
        failures.keySet().retainAll(current.getAccounts().keySet());
        inFlight.keySet().retainAll(current.getAccounts().keySet());
        parameters.keySet().retainAll(current.getAccounts().keySet());

        for (TotpAccount account : current.getAccounts().values()) {
            TotpParameters previous = parameters.put(account.getId(), account.getParameters());
            if (!account.getParameters().equals(previous)) {
                invalidate(account.getId());
            }
        }
    }
}
