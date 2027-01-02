package com.example.codepop.application;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.totp.TotpTimeStep;

import org.junit.Test;

import java.time.Instant;
import java.util.Collections;
import java.util.UUID;

import static org.junit.Assert.*;

public class OtpCodeCacheTest {
    private final OtpCodeCache cache = new OtpCodeCache();
    private final UUID id = UUID.randomUUID();
    private final TotpCode code = new TotpCode("123456", TotpTimeStep.at(Instant.EPOCH, TotpParameters.DEFAULT));

    @Test
    public void transientFailuresRetryButDamagedSecretsRemainUntilExplicitRepair() {
        long token = cache.tryBeginLoad(id);
        cache.failLoad(id, token, SecretAccessException.Reason.KEY_UNAVAILABLE);
        assertTrue(cache.getFailure(id).canRetry());
        assertEquals(-1, cache.tryBeginLoad(id));

        cache.retryTransientFailures();
        token = cache.tryBeginLoad(id);
        assertTrue(token >= 0);
        cache.failLoad(id, token, SecretAccessException.Reason.INVALID_CIPHERTEXT);
        cache.retryTransientFailures();
        assertNotNull(cache.getFailure(id));
        assertEquals(-1, cache.tryBeginLoad(id));
    }

    @Test
    public void oldCompletionCannotCancelOrReplaceNewLoad() {
        long oldToken = cache.tryBeginLoad(id);
        cache.invalidate(id);
        long newToken = cache.tryBeginLoad(id);
        cache.completeLoad(id, oldToken, code);

        assertEquals(-1, cache.tryBeginLoad(id));
        assertNull(cache.getCode(id));
        cache.completeLoad(id, newToken, code);
        assertEquals(code, cache.getCode(id));
    }

    @Test
    public void deletionRejectsLateResultEvenIfIdIsLaterReused() {
        long oldToken = cache.tryBeginLoad(id);
        cache.syncWithCatalog(
                new AccountCatalog(Collections.emptyList(), Collections.emptyList(), Collections.emptyList()));
        long newToken = cache.tryBeginLoad(id);
        cache.completeLoad(id, oldToken, code);

        assertNull(cache.getCode(id));
        cache.completeLoad(id, newToken, code);
        assertEquals(code, cache.getCode(id));
    }

    @Test
    public void parameterSnapshotSurvivesScreenRecreation() {
        TotpAccount original = TotpAccount.builder(id, "a", Instant.EPOCH).build();
        cache.syncWithCatalog(catalog(original));
        cache.completeLoad(id, cache.tryBeginLoad(id), code);

        TotpAccount changed = original.toBuilder()
                                      .parameters(com.example.codepop.totp.TotpParameters.of(
                                              com.example.codepop.totp.OtpAlgorithm.SHA512, 8, 60))
                                      .build();
        cache.syncWithCatalog(catalog(changed));
        assertNull(cache.getCode(id));
    }

    private AccountCatalog catalog(TotpAccount account) {
        return new AccountCatalog(Collections.singleton(account), Collections.emptyList(), Collections.emptyList());
    }
}
