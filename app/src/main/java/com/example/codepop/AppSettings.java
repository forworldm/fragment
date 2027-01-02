package com.example.codepop;

import android.content.Context;
import android.content.SharedPreferences;

import com.example.codepop.accounts.AccountQuery;

/** Non-sensitive UI preferences stored in SharedPreferences. */
public final class AppSettings {
    private static final String PREFS_NAME = "codepop_ui_settings";
    private static final String KEY_FLAG_SECURE = "flag_secure";
    private static final String KEY_COMPACT_MODE = "compact_mode";
    private static final String KEY_SHOW_TAGS = "show_tags";
    private static final String KEY_CLIPBOARD_CLEAR_SECONDS = "clipboard_clear_seconds";
    private static final String KEY_DEFAULT_SORT = "default_sort";

    private final SharedPreferences prefs;

    public AppSettings(Context context) {
        this.prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public boolean isFlagSecureEnabled() {
        return prefs.getBoolean(KEY_FLAG_SECURE, true);
    }

    public void setFlagSecureEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_FLAG_SECURE, enabled).apply();
    }

    public boolean isCompactMode() {
        return prefs.getBoolean(KEY_COMPACT_MODE, false);
    }

    public void setCompactMode(boolean compact) {
        prefs.edit().putBoolean(KEY_COMPACT_MODE, compact).apply();
    }

    public boolean isShowTags() {
        return prefs.getBoolean(KEY_SHOW_TAGS, true);
    }

    public void setShowTags(boolean show) {
        prefs.edit().putBoolean(KEY_SHOW_TAGS, show).apply();
    }

    public int getClipboardClearSeconds() {
        return prefs.getInt(KEY_CLIPBOARD_CLEAR_SECONDS, 30);
    }

    public void setClipboardClearSeconds(int seconds) {
        prefs.edit().putInt(KEY_CLIPBOARD_CLEAR_SECONDS, seconds).apply();
    }

    public AccountQuery.Sort getDefaultSort() {
        String name = prefs.getString(KEY_DEFAULT_SORT, AccountQuery.Sort.MANUAL.name());
        try {
            return AccountQuery.Sort.valueOf(name);
        } catch (IllegalArgumentException e) {
            return AccountQuery.Sort.MANUAL;
        }
    }

    public void setDefaultSort(AccountQuery.Sort sort) {
        prefs.edit().putString(KEY_DEFAULT_SORT, sort.name()).apply();
    }
}
