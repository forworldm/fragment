package com.example.codepop.ui.home;

import android.content.Context;

import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.application.otp.OtpCodeLoader;
import com.example.codepop.totp.TotpCode;
import com.example.codepop.ui.common.OtpFormatter;
import com.example.codepop.ui.common.UiErrorMessages;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Projects account metadata and OTP state into display rows; owns no view or persistence writes. */
final class AccountRowPresenter {
    private final Context context;
    private final OtpCodeCache cache;
    private final OtpCodeLoader loader;
    private final Runnable changed;
    private final Map<UUID, String> cachedBadges = new HashMap<>();
    private AccountCatalog catalog;
    private boolean reorderMode;

    AccountRowPresenter(Context context, OtpCodeCache cache, OtpCodeLoader loader, Runnable changed) {
        this.context = context.getApplicationContext();
        this.cache = cache;
        this.loader = loader;
        this.changed = changed;
    }

    void updateMetadata(AccountCatalog catalog, List<TotpAccount> accounts, boolean showTags) {
        this.catalog = catalog;
        cachedBadges.clear();
        for (TotpAccount account : accounts) {
            cachedBadges.put(account.getId(), buildBadges(account, showTags));
        }
    }

    void setReorderMode(boolean reorderMode) {
        this.reorderMode = reorderMode;
    }

    AccountRowUiState buildRow(TotpAccount account, Instant now, boolean compact, boolean loadCode) {
        String badges = cachedBadges.getOrDefault(account.getId(), "");
        String title = OtpFormatter.primaryTitle(account);
        String subtitle = OtpFormatter.secondarySubtitle(account);

        if (now.isBefore(account.getParameters().getInitialTime())) {
            return new AccountRowUiState(account, title, subtitle, badges, "", null,
                    context.getString(R.string.error_time_before_t0), false, 0, 0, false, compact, reorderMode);
        }

        OtpCodeCache.Failure failure = cache.getFailure(account.getId());
        if (failure != null) {
            return new AccountRowUiState(account, title, subtitle, badges, "", null,
                    failure.reason == null ? context.getString(R.string.home_code_unavailable)
                                           : UiErrorMessages.forSecret(context, failure.reason),
                    failure.canFix(), 0, 0, false, compact, reorderMode);
        }

        TotpCode code = cache.getCode(account.getId());
        if (code == null || !code.getTimeStep().isValidAt(now)) {
            if (loadCode) {
                loader.request(account, changed);
            }
            return new AccountRowUiState(account, title, subtitle, badges,
                    context.getString(R.string.home_secret_loading), null, null, false, 0, 0, false, compact,
                    reorderMode);
        }

        Duration remaining = code.getTimeStep().remainingAt(now);
        long remainingNanos = remaining.toNanos();
        long periodNanos = Duration.ofSeconds(code.getTimeStep().getPeriodSeconds()).toNanos();
        int seconds = OtpFormatter.remainingSecondsCeil(remainingNanos);
        int progress = OtpFormatter.progressPermille(remainingNanos, periodNanos);
        boolean expiringSoon = seconds <= 5;
        return new AccountRowUiState(account, title, subtitle, badges, OtpFormatter.formatDisplay(code.getValue()),
                code.getValue(), null, false, seconds, progress, expiringSoon, compact, reorderMode);
    }

    private String buildBadges(TotpAccount account, boolean showTags) {
        if (catalog == null) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        if (account.getGroupId() != null) {
            AccountGroup group = catalog.getGroups().get(account.getGroupId());
            if (group != null) {
                parts.add(group.getName());
            }
        }
        if (showTags) {
            List<AccountTag> tags = catalog.getAccountTags(account.getId());
            int shown = Math.min(2, tags.size());
            for (int i = 0; i < shown; i++) {
                parts.add("#" + tags.get(i).getName());
            }
            if (tags.size() > 2) {
                parts.add(context.getString(R.string.home_more_tags, tags.size() - 2));
            }
        }
        return String.join("  ", parts);
    }
}
