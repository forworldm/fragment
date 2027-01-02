package com.example.codepop.ui.common;

import android.content.Context;

import com.example.codepop.R;

/** Localized names for account references shared by multiple screens. */
public final class AccountDisplayNames {
    private AccountDisplayNames() {
    }

    public static String format(Context context, String issuer, String label) {
        if (issuer.isEmpty() && label.isEmpty()) {
            return context.getString(R.string.transfer_unnamed);
        }
        if (issuer.isEmpty()) {
            return label;
        }
        return label.isEmpty() ? issuer : issuer + " · " + label;
    }
}
