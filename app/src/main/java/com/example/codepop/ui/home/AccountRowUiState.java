package com.example.codepop.ui.home;

import com.example.codepop.accounts.TotpAccount;

import java.util.Objects;
import java.util.UUID;

/** Derived UI row model so group/tag renames and code changes trigger DiffUtil updates. */
public final class AccountRowUiState {
    public final TotpAccount account;
    public final String title;
    public final String subtitle;
    public final String badges;
    public final String displayCode;
    public final String rawCode;
    public final String errorMessage;
    public final boolean canFixSecret;
    public final int remainingSeconds;
    public final int progressPermille;
    public final boolean expiringSoon;
    public final boolean compactMode;
    public final boolean reorderMode;

    public AccountRowUiState(
            TotpAccount account,
            String title,
            String subtitle,
            String badges,
            String displayCode,
            String rawCode,
            String errorMessage,
            boolean canFixSecret,
            int remainingSeconds,
            int progressPermille,
            boolean expiringSoon,
            boolean compactMode,
            boolean reorderMode
    ) {
        this.account = account;
        this.title = title;
        this.subtitle = subtitle;
        this.badges = badges;
        this.displayCode = displayCode;
        this.rawCode = rawCode;
        this.errorMessage = errorMessage;
        this.canFixSecret = canFixSecret;
        this.remainingSeconds = remainingSeconds;
        this.progressPermille = progressPermille;
        this.expiringSoon = expiringSoon;
        this.compactMode = compactMode;
        this.reorderMode = reorderMode;
    }

    public UUID getId() {
        return account.getId();
    }

    public boolean sameContent(AccountRowUiState other) {
        return account.equals(other.account)
                && Objects.equals(title, other.title)
                && Objects.equals(subtitle, other.subtitle)
                && Objects.equals(badges, other.badges)
                && Objects.equals(displayCode, other.displayCode)
                && Objects.equals(rawCode, other.rawCode)
                && Objects.equals(errorMessage, other.errorMessage)
                && canFixSecret == other.canFixSecret
                && remainingSeconds == other.remainingSeconds
                && progressPermille == other.progressPermille
                && expiringSoon == other.expiringSoon
                && compactMode == other.compactMode
                && reorderMode == other.reorderMode;
    }

    public boolean onlyTimingChanged(AccountRowUiState other) {
        return account.equals(other.account)
                && Objects.equals(title, other.title)
                && Objects.equals(subtitle, other.subtitle)
                && Objects.equals(badges, other.badges)
                && Objects.equals(displayCode, other.displayCode)
                && Objects.equals(rawCode, other.rawCode)
                && Objects.equals(errorMessage, other.errorMessage)
                && canFixSecret == other.canFixSecret
                && compactMode == other.compactMode
                && reorderMode == other.reorderMode
                && (remainingSeconds != other.remainingSeconds
                        || progressPermille != other.progressPermille
                        || expiringSoon != other.expiringSoon);
    }
}
