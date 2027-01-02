package com.example.codepop.ui.common;

import android.app.Activity;
import android.view.WindowManager;

/** Applies or clears FLAG_SECURE on activity windows. */
public final class WindowSecurity {
    private WindowSecurity() {
    }

    public static void apply(Activity activity, boolean secure) {
        if (secure) {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }
}
