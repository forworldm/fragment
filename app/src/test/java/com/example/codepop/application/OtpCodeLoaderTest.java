package com.example.codepop.application;

import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.application.otp.OtpCodeLoader;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.totp.HotpGenerator;
import com.example.codepop.totp.TotpGenerator;
import com.example.codepop.totp.jca.JcaTotp;

import org.junit.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.Queue;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

public class OtpCodeLoaderTest {
    private final OtpCodeCache cache = new OtpCodeCache();
    private final TotpAccount account = TotpAccount.builder(UUID.randomUUID(), "a", Instant.EPOCH).build();
    private final Queue<Runnable> jobs = new ArrayDeque<>();
    private final Queue<Runnable> callbacks = new ArrayDeque<>();
    private final MutableClock clock = new MutableClock();
    private final AtomicInteger notifications = new AtomicInteger();

    @Test
    public void queuedLoadSamplesExecutionTimeAndClearsSecretBeforeCallback() {
        byte[] secret = {1, 2, 3};
        OtpCodeLoader loader = loader(id -> secret, JcaTotp.createGenerator());
        clock.now = Instant.ofEpochSecond(29);
        loader.request(account, notifications::incrementAndGet);
        loader.request(account, notifications::incrementAndGet);
        assertEquals(1, jobs.size());

        clock.now = Instant.ofEpochSecond(31);
        jobs.remove().run();
        assertArrayEquals(new byte[3], secret);
        assertNull(cache.getCode(account.getId()));

        callbacks.remove().run();
        assertEquals(1L, cache.getCode(account.getId()).getCounter());
        assertEquals(1, notifications.get());
    }

    @Test
    public void generationFailureClearsSecretAndWaitsForExplicitRetry() {
        byte[] secret = {1, 2, 3};
        TotpGenerator failing = new TotpGenerator(new HotpGenerator(
                (algorithm, key, message) -> { throw new IllegalStateException("Provider unavailable"); }));
        OtpCodeLoader loader = loader(id -> secret, failing);
        loader.request(account, notifications::incrementAndGet);
        jobs.remove().run();
        assertArrayEquals(new byte[3], secret);
        callbacks.remove().run();
        assertNull(cache.getCode(account.getId()));
        assertNotNull(cache.getFailure(account.getId()));

        loader.request(account, notifications::incrementAndGet);
        assertEquals(0, jobs.size());
        cache.retryTransientFailures();
        loader.request(account, notifications::incrementAndGet);
        assertEquals(1, jobs.size());
    }

    @Test
    public void callbackFromReplacedSecretCannotRestoreOldCode() {
        OtpCodeLoader loader = loader(id -> new byte[] {1, 2, 3}, JcaTotp.createGenerator());
        loader.request(account, notifications::incrementAndGet);
        jobs.remove().run();

        cache.invalidate(account.getId());
        loader.request(account, notifications::incrementAndGet);
        callbacks.remove().run();
        assertNull(cache.getCode(account.getId()));

        loader.request(account, notifications::incrementAndGet);
        assertEquals(1, jobs.size());
        jobs.remove().run();
        callbacks.remove().run();
        assertNotNull(cache.getCode(account.getId()));
    }

    @Test
    public void secretReadFailureKeepsItsReasonForUiRepair() {
        OtpCodeLoader loader = loader(id -> {
            throw new SecretAccessException(SecretAccessException.Reason.MISSING_SECRET);
        }, JcaTotp.createGenerator());
        loader.request(account, notifications::incrementAndGet);
        jobs.remove().run();
        callbacks.remove().run();

        assertEquals(SecretAccessException.Reason.MISSING_SECRET, cache.getFailure(account.getId()).reason);
        cache.retryTransientFailures();
        loader.request(account, notifications::incrementAndGet);
        assertEquals(0, jobs.size());
    }

    private OtpCodeLoader loader(OtpCodeLoader.SecretSource secrets, TotpGenerator generator) {
        return new OtpCodeLoader(cache, secrets, generator, clock, jobs::add, callbacks::add);
    }

    private static final class MutableClock extends Clock {
        private Instant now = Instant.EPOCH;

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(now, zone);
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
