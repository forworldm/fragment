package com.example.codepop.ui.common;

import com.example.codepop.accounts.TotpAccount;

/** Pure display formatting for OTP codes and account identity labels. */
public final class OtpFormatter {
    private OtpFormatter() {
    }

    public static String formatDisplay(String code) {
        if (code == null) {
            return "";
        }
        int length = code.length();
        if (length == 6 || length == 7) {
            return code.substring(0, 3) + " " + code.substring(3);
        }
        if (length == 8) {
            return code.substring(0, 4) + " " + code.substring(4);
        }
        return code;
    }

    public static String primaryTitle(TotpAccount account) {
        if (!account.getIssuer().isEmpty()) {
            return account.getIssuer();
        }
        return account.getLabel();
    }

    public static String secondarySubtitle(TotpAccount account) {
        if (!account.getIssuer().isEmpty() && !account.getLabel().isEmpty()) {
            return account.getLabel();
        }
        return "";
    }

    public static int remainingSecondsCeil(long remainingNanos) {
        if (remainingNanos <= 0L) {
            return 0;
        }
        return (int) ((remainingNanos + 999_999_999L) / 1_000_000_000L);
    }

    /** Overflow-safe 0..1000 progress ratio for any valid period up to Integer.MAX_VALUE seconds. */
    public static int progressPermille(long remainingNanos, long periodNanos) {
        if (periodNanos <= 0L || remainingNanos <= 0L) {
            return 0;
        }
        if (remainingNanos >= periodNanos) {
            return 1000;
        }
        return (int) Math.max(0L, Math.min(1000L,
                Math.round(((double) remainingNanos / (double) periodNanos) * 1000.0)));
    }
}
