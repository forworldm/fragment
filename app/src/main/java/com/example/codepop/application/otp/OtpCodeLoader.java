package com.example.codepop.application.otp;

import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.TotpGenerator;

import java.time.Clock;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.Executor;

/** Loads and clears secrets off the UI thread, sampling time when the queued operation actually runs. */
public final class OtpCodeLoader {
    public interface SecretSource {
        byte[] load(UUID id);
    }

    private final OtpCodeCache cache;
    private final SecretSource secrets;
    private final TotpGenerator generator;
    private final Clock clock;
    private final Executor worker;
    private final Executor callbacks;

    public OtpCodeLoader(OtpCodeCache cache, SecretSource secrets, TotpGenerator generator, Clock clock,
            Executor worker, Executor callbacks) {
        this.cache = cache;
        this.secrets = secrets;
        this.generator = generator;
        this.clock = clock;
        this.worker = worker;
        this.callbacks = callbacks;
    }

    public void request(TotpAccount account, Runnable onChanged) {
        long token = cache.tryBeginLoad(account.getId());
        if (token < 0L) {
            return;
        }

        worker.execute(() -> {
            try {
                byte[] secret = secrets.load(account.getId());
                TotpCode code;
                try {
                    code = generator.generate(secret, clock.instant(), account.getParameters());
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }

                callbacks.execute(() -> {
                    cache.completeLoad(account.getId(), token, code);
                    onChanged.run();
                });
            } catch (RuntimeException error) {
                SecretAccessException.Reason reason =
                        error instanceof SecretAccessException ? ((SecretAccessException) error).getReason() : null;
                callbacks.execute(() -> {
                    cache.failLoad(account.getId(), token, reason);
                    onChanged.run();
                });
            }
        });
    }
}
