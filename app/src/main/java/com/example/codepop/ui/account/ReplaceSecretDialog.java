package com.example.codepop.ui.account;

import android.content.Context;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;

import androidx.appcompat.app.AlertDialog;

import com.example.codepop.R;
import com.example.codepop.databinding.DialogReplaceSecretBinding;
import com.example.codepop.totp.Base32;
import com.example.codepop.ui.common.SecretInputHelper;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.Arrays;

/** Isolated dialog for replacing or repairing an account's encrypted secret. */
public final class ReplaceSecretDialog {
    public interface Listener {
        void onSubmit(byte[] secret, Runnable onSuccess, ErrorCallback onError);
    }

    public interface ErrorCallback {
        void onError(String message);
    }

    private ReplaceSecretDialog() {
    }

    public static void show(Context context, Listener listener) {
        DialogReplaceSecretBinding binding = DialogReplaceSecretBinding.inflate(LayoutInflater.from(context));
        AlertDialog dialog = new MaterialAlertDialogBuilder(context)
                .setTitle(R.string.account_replace_secret)
                .setView(binding.getRoot())
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_save, null)
                .create();

        binding.secretInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
                binding.secretLayout.setError(null);
                binding.secretCleanBanner.setVisibility(
                        SecretInputHelper.hasSeparators(s == null ? "" : s.toString())
                                ? View.VISIBLE : View.GONE);
            }

            @Override
            public void afterTextChanged(Editable s) {
            }
        });

        binding.cleanSecretButton.setOnClickListener(v -> {
            String raw = binding.secretInput.getText() == null ? "" : binding.secretInput.getText().toString();
            String cleaned = SecretInputHelper.stripSeparators(raw);
            binding.secretInput.setText(cleaned);
            binding.secretInput.setSelection(cleaned.length());
        });

        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String raw = binding.secretInput.getText() == null ? "" : binding.secretInput.getText().toString();
            if (raw.isEmpty()) {
                binding.secretLayout.setError(context.getString(R.string.account_secret_required));
                return;
            }
            byte[] decoded;
            try {
                decoded = Base32.decode(raw);
            } catch (IllegalArgumentException e) {
                binding.secretLayout.setError(context.getString(R.string.account_secret_invalid));
                return;
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
            listener.onSubmit(decoded, () -> {
                Arrays.fill(decoded, (byte) 0);
                dialog.dismiss();
            }, message -> {
                Arrays.fill(decoded, (byte) 0);
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                binding.secretLayout.setError(message);
            });
        }));

        dialog.show();
    }
}
