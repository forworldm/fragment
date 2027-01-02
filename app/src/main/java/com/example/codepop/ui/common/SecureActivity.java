package com.example.codepop.ui.common;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.example.codepop.CodePopApp;
import com.example.codepop.application.lock.PinEntrySession;
import com.example.codepop.ui.lock.AppLockActivity;

/** Base activity that enforces FLAG_SECURE, system bar contrast, and safe-area helpers. */
public abstract class SecureActivity extends AppCompatActivity {
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyWindowSecurity();
        applySystemBarAppearance();
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyWindowSecurity();
        applySystemBarAppearance();
        if (requiresAppLock() && app().getAppLock().isLocked()) {
            startActivity(AppLockActivity.createIntent(this, PinEntrySession.Mode.UNLOCK));
            overridePendingTransition(0, 0);
        }
    }

    protected boolean requiresAppLock() {
        return true;
    }

    protected void applyWindowSecurity() {
        WindowSecurity.apply(this, app().getSettings().isFlagSecureEnabled());
    }

    /** Adds navigation-bar (and optionally IME) inset padding on top of the view's initial bottom padding. */
    protected static void applyBottomInsetPadding(View target, boolean includeIme) {
        int baseBottom = target.getPaddingBottom();
        int mask = includeIme
                ? (WindowInsetsCompat.Type.navigationBars() | WindowInsetsCompat.Type.ime())
                : WindowInsetsCompat.Type.navigationBars();
        ViewCompat.setOnApplyWindowInsetsListener(target, (v, insets) -> {
            Insets bars = insets.getInsets(mask);
            v.setPadding(v.getPaddingLeft(), v.getPaddingTop(), v.getPaddingRight(), baseBottom + bars.bottom);
            return insets;
        });
        ViewCompat.requestApplyInsets(target);
    }

    /** Adds navigation-bar bottom margin on top of a FAB's initial bottom margin. */
    protected static void applyBottomInsetMargin(View target) {
        ViewGroup.MarginLayoutParams initial = (ViewGroup.MarginLayoutParams) target.getLayoutParams();
        int baseMargin = initial.bottomMargin;
        ViewCompat.setOnApplyWindowInsetsListener(target, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            params.bottomMargin = baseMargin + bars.bottom;
            v.setLayoutParams(params);
            return insets;
        });
        ViewCompat.requestApplyInsets(target);
    }

    protected static void focusAndShowKeyboard(AlertDialog dialog, EditText input) {
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        }
        input.requestFocus();
    }

    private void applySystemBarAppearance() {
        boolean isNight = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(!isNight);
        controller.setAppearanceLightNavigationBars(!isNight);
    }

    protected CodePopApp app() {
        return (CodePopApp) getApplication();
    }
}
