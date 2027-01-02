package com.example.codepop.ui.common;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;

/** Copies OTP codes with Android 13+ sensitivity marking and optional auto-clear. */
public final class ClipboardHelper {
    private static final String EXTRA_IS_SENSITIVE_COMPAT = "android.content.extra.IS_SENSITIVE";

    private final ClipboardManager clipboardManager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable pendingClear;
    private String lastCopiedValue;
    private long lastCopiedTimestamp = -1L;
    private String lastToken;
    private static final String OWNER_TOKEN = "com.example.codepop.CLIP_TOKEN";

    public ClipboardHelper(Context context) {
        this.clipboardManager = (ClipboardManager) context.getApplicationContext()
                .getSystemService(Context.CLIPBOARD_SERVICE);
    }

    public void copyCode(String label, String code, int clearAfterSeconds) {
        if (clipboardManager == null) {
            return;
        }
        ClipData clip = ClipData.newPlainText(label, code);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean(Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? ClipDescription.EXTRA_IS_SENSITIVE
                : EXTRA_IS_SENSITIVE_COMPAT, true);
        lastToken = java.util.UUID.randomUUID().toString();
        extras.putString(OWNER_TOKEN, lastToken);
        clip.getDescription().setExtras(extras);
        clipboardManager.setPrimaryClip(clip);

        cancelPendingClear();
        lastCopiedValue = code;
        lastCopiedTimestamp = readPrimaryClipTimestamp();
        if (clearAfterSeconds > 0) {
            pendingClear = this::clearIfUnchanged;
            handler.postDelayed(pendingClear, clearAfterSeconds * 1000L);
        }
    }

    private void clearIfUnchanged() {
        pendingClear = null;
        if (clipboardManager == null || lastCopiedValue == null) {
            return;
        }
        String expected = lastCopiedValue;
        String token = lastToken;
        lastToken = null;
        long expectedTimestamp = lastCopiedTimestamp;
        lastCopiedValue = null;
        lastCopiedTimestamp = -1L;
        try {
            ClipData current = clipboardManager.getPrimaryClip();
            if (current == null || current.getItemCount() == 0) {
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && expectedTimestamp >= 0L) {
                long currentTimestamp = current.getDescription().getTimestamp();
                if (currentTimestamp != expectedTimestamp) {
                    return;
                }
            }
            PersistableBundle extras = current.getDescription().getExtras();
            if (token == null || extras == null || !token.equals(extras.getString(OWNER_TOKEN))) {
                return;
            }
            CharSequence text = current.getItemAt(0).getText();
            if (text != null && expected.contentEquals(text)) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    clipboardManager.clearPrimaryClip();
                } else {
                    clipboardManager.setPrimaryClip(ClipData.newPlainText("", ""));
                }
            }
        } catch (SecurityException ignored) {
            // Best-effort cleanup; Android may deny background clipboard reads.
        }
    }

    private long readPrimaryClipTimestamp() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || clipboardManager == null) {
            return -1L;
        }
        try {
            ClipDescription description = clipboardManager.getPrimaryClipDescription();
            return description == null ? -1L : description.getTimestamp();
        } catch (SecurityException ignored) {
            return -1L;
        }
    }

    private void cancelPendingClear() {
        if (pendingClear != null) {
            handler.removeCallbacks(pendingClear);
            pendingClear = null;
        }
    }
}
