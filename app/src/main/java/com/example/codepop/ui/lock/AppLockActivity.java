package com.example.codepop.ui.lock;

import android.animation.ObjectAnimator;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.View;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleEventObserver;
import androidx.lifecycle.ViewModelProvider;

import com.example.codepop.R;
import com.example.codepop.application.lock.PinEntrySession;
import com.example.codepop.databinding.ActivityAppLockBinding;
import com.example.codepop.ui.common.SecureActivity;
import com.google.android.material.button.MaterialButton;

/** Renders the retained PIN session and adapts system biometric authentication. */
public final class AppLockActivity extends SecureActivity {
    public static final String EXTRA_MODE = "mode";

    private ActivityAppLockBinding binding;
    private View[] dots;
    private MaterialButton[] digitButtons;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PinEntrySession session;
    private BiometricPrompt biometricPrompt;
    private PinEntrySession.Message lastMessage = PinEntrySession.Message.NONE;
    private final Runnable cooldownTicker = this::renderState;

    public static Intent createIntent(Context context, PinEntrySession.Mode mode) {
        return new Intent(context, AppLockActivity.class).putExtra(EXTRA_MODE, mode.name());
    }

    public static boolean isBiometricAvailable(Context context) {
        return BiometricManager.from(context)
                .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @Override
    protected boolean requiresAppLock() {
        return false;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityAppLockBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        applyBottomInsetPadding(binding.lockContent, false);
        PinEntrySession.Mode mode = PinEntrySession.Mode.valueOf(getIntent().getStringExtra(EXTRA_MODE));
        session = new ViewModelProvider(this).get(AppLockViewModel.class).initialize(app(), mode);

        binding.toolbar.setVisibility(mode == PinEntrySession.Mode.UNLOCK ? View.INVISIBLE : View.VISIBLE);
        binding.toolbar.setNavigationOnClickListener(v -> handleBack());
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBack();
            }
        });

        dots = new View[] {
                binding.dot0, binding.dot1, binding.dot2,
                binding.dot3, binding.dot4, binding.dot5
        };
        digitButtons = new MaterialButton[] {
                binding.key0, binding.key1, binding.key2, binding.key3, binding.key4,
                binding.key5, binding.key6, binding.key7, binding.key8, binding.key9
        };
        for (int i = 0; i < digitButtons.length; i++) {
            char digit = (char) ('0' + i);
            digitButtons[i].setOnClickListener(v -> {
                if (session.canEnterPin()) {
                    v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
                    session.digit(digit);
                }
            });
        }
        binding.keyBackspace.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            session.backspace();
        });
        binding.keyBiometric.setOnClickListener(v -> showBiometricPrompt(false));
        createBiometricPrompt();

        getLifecycle().addObserver((LifecycleEventObserver) (owner, event) -> {
            if (event == Lifecycle.Event.ON_RESUME) {
                session.onForeground();
                renderState();
                if (!isFinishing()) {
                    showBiometricPrompt(true);
                }
            }
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        session.attach(this::renderState);
    }

    @Override
    protected void onStop() {
        session.detach();
        handler.removeCallbacks(cooldownTicker);
        super.onStop();
    }

    private void handleBack() {
        if (session.getMode() == PinEntrySession.Mode.UNLOCK) {
            moveTaskToBack(true);
        } else if (!session.isBusy()) {
            finish();
        }
    }

    private void renderState() {
        handler.removeCallbacks(cooldownTicker);
        if (session.getStage() == PinEntrySession.Stage.COMPLETE
                && getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
            setResult(RESULT_OK, new Intent().putExtra(EXTRA_MODE, session.getMode().name()));
            finish();
            return;
        }

        updateHeaders();
        for (int i = 0; i < dots.length; i++) {
            dots[i].setBackgroundResource(i < session.getInputLength()
                    ? R.drawable.bg_pin_dot_filled : R.drawable.bg_pin_dot_empty);
        }
        boolean enabled = session.canEnterPin();
        for (MaterialButton button : digitButtons) {
            button.setEnabled(enabled);
        }
        binding.keyBackspace.setEnabled(enabled && session.getInputLength() > 0);

        boolean biometricVisible = session.getMode() == PinEntrySession.Mode.UNLOCK
                && app().getAppLock().isBiometricEnabled() && isBiometricAvailable(this);
        binding.keyBiometric.setVisibility(biometricVisible ? View.VISIBLE : View.INVISIBLE);
        binding.keyBiometric.setEnabled(session.canUseBiometric());

        long remaining = session.remainingCooldownMs();
        if (remaining > 0L) {
            binding.errorText.setText(getString(R.string.lock_cooldown, (remaining + 999L) / 1000L));
            if (getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) {
                handler.postDelayed(cooldownTicker, 500L);
            }
        } else {
            renderMessage();
        }
    }

    private void updateHeaders() {
        PinEntrySession.Stage stage = session.getStage();
        if (stage == PinEntrySession.Stage.ENTER_NEW) {
            binding.titleText.setText(session.getMode() == PinEntrySession.Mode.CHANGE
                    ? R.string.lock_title_change_new : R.string.lock_title_setup);
            binding.subtitleText.setText(R.string.lock_subtitle_setup);
        } else if (stage == PinEntrySession.Stage.CONFIRM_NEW) {
            binding.titleText.setText(R.string.lock_title_confirm);
            binding.subtitleText.setText(R.string.lock_subtitle_confirm);
        } else if (session.getMode() == PinEntrySession.Mode.UNLOCK) {
            binding.titleText.setText(R.string.lock_title_unlock);
            binding.subtitleText.setText(R.string.lock_subtitle_enter);
        } else {
            binding.titleText.setText(R.string.lock_title_verify);
            binding.subtitleText.setText(R.string.lock_subtitle_verify);
        }
    }

    private void renderMessage() {
        PinEntrySession.Message message = session.getMessage();
        switch (message) {
            case WRONG_PIN:
                binding.errorText.setText(R.string.lock_error_wrong_pin);
                break;
            case MISMATCH:
                binding.errorText.setText(R.string.lock_error_mismatch);
                break;
            case STORAGE_FAILURE:
                binding.errorText.setText(R.string.lock_error_storage);
                break;
            case CREDENTIALS_UNAVAILABLE:
                binding.errorText.setText(R.string.lock_error_unavailable);
                break;
            default:
                binding.errorText.setText("");
                break;
        }
        if (message != PinEntrySession.Message.NONE && message != lastMessage) {
            binding.dotsContainer.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            float offset = 12f * getResources().getDisplayMetrics().density;
            ObjectAnimator.ofFloat(binding.dotsContainer, "translationX",
                            0f, -offset, offset, -offset * 0.6f, offset * 0.6f, 0f)
                    .setDuration(280L).start();
        }
        lastMessage = message;
    }

    private void createBiometricPrompt() {
        biometricPrompt = new BiometricPrompt(this, ContextCompat.getMainExecutor(this),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        session.biometricFinished(true);
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        session.biometricFinished(false);
                    }
                });
    }

    private void showBiometricPrompt(boolean automatic) {
        if (!isBiometricAvailable(this) || !session.beginBiometric(automatic)) {
            return;
        }
        BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(getString(R.string.lock_biometric_title))
                .setSubtitle(getString(R.string.lock_biometric_subtitle))
                .setNegativeButtonText(getString(R.string.lock_biometric_use_pin))
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .build();
        biometricPrompt.authenticate(info);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        session.detach();
        if (isFinishing()) {
            biometricPrompt.cancelAuthentication();
        }
        super.onDestroy();
    }
}
