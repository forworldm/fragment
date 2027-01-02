package com.example.codepop.ui.qr;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.lifecycle.ViewModelProvider;

import com.example.codepop.R;
import com.example.codepop.application.transfer.AccountExportOperations;
import com.example.codepop.application.transfer.ExportRequest;
import com.example.codepop.databinding.ActivityQrExportBinding;
import com.example.codepop.storage.StorageException;
import com.example.codepop.transfer.TransferException;
import com.example.codepop.ui.common.AccountDisplayNames;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.TransferDocumentIo;
import com.example.codepop.ui.common.UiErrorMessages;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Displays plaintext exports as QR codes by default; warns only when actually saving to disk.
 */
public final class QrExportActivity extends SecureActivity {
    private static final String EXTRA_FORMAT = "format";
    private static final String EXTRA_ACCOUNT_IDS = "account_ids";
    private static final String EXTRA_BATCH_SIZE = "batch_size";

    private ActivityQrExportBinding binding;
    private QrExportViewModel model;
    private AlertDialog progressDialog;
    private AlertDialog confirmDialog;

    private final ActivityResultLauncher<String> savePngLauncher =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("image/png"),
                    this::onDestinationChosen);

    private final ActivityResultLauncher<String> saveJsonLauncher =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("application/json"),
                    this::onDestinationChosen);

    private final ActivityResultLauncher<String> saveTextLauncher =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("text/plain"),
                    this::onDestinationChosen);

    public static Intent createIntent(Context context, ExportRequest.Format format,
                                      Collection<UUID> accountIds, int batchSize) {
        Intent intent = new Intent(context, QrExportActivity.class);
        intent.putExtra(EXTRA_FORMAT, format.name());
        ArrayList<String> ids = new ArrayList<>(accountIds.size());
        for (UUID id : accountIds) {
            ids.add(id.toString());
        }
        intent.putStringArrayListExtra(EXTRA_ACCOUNT_IDS, ids);
        intent.putExtra(EXTRA_BATCH_SIZE, batchSize);
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        model = new ViewModelProvider(this).get(QrExportViewModel.class);
        binding = ActivityQrExportBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);
        binding.toolbar.setNavigationOnClickListener(v -> finish());
        applyBottomInsetPadding(binding.qrExportBottomBar, false);

        ExportRequest.Format format = ExportRequest.Format.valueOf(
                getIntent().getStringExtra(EXTRA_FORMAT));
        int titleRes = format == ExportRequest.Format.GOOGLE
                ? R.string.export_google_action : R.string.export_totp_cli_action;
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(titleRes);
        }

        ArrayList<String> rawIds = getIntent().getStringArrayListExtra(EXTRA_ACCOUNT_IDS);
        List<UUID> accountIds = new ArrayList<>();
        if (rawIds != null) {
            for (String raw : rawIds) {
                accountIds.add(UUID.fromString(raw));
            }
        }
        int batchSize = getIntent().getIntExtra(EXTRA_BATCH_SIZE, 10);

        binding.prevButton.setOnClickListener(v -> {
            model.showPage(app(), model.currentPage - 1);
        });
        binding.nextButton.setOnClickListener(v -> {
            model.showPage(app(), model.currentPage + 1);
        });
        binding.saveQrButton.setOnClickListener(v -> confirmDiskSave(true));
        binding.saveFileButton.setOnClickListener(v -> confirmDiskSave(false));

        if (savedInstanceState != null && !model.generated && !model.isBusy()) {
            model.currentPage = savedInstanceState.getInt("page");
            if (savedInstanceState.getBoolean("hadSnapshot")) {
                Toast.makeText(this, R.string.qr_export_restarted, Toast.LENGTH_LONG).show();
            }
        }
        model.generate(app(), format, accountIds, batchSize);
    }

    @Override
    protected void onStart() {
        super.onStart();
        model.attach(this::renderState);
    }

    @Override
    protected void onStop() {
        model.detach();
        dismissProgress();
        if (confirmDialog != null) {
            confirmDialog.dismiss();
            confirmDialog = null;
        }
        super.onStop();
    }

    private void renderState() {
        if (model.isBusy()) {
            showProgress();
            return;
        }
        dismissProgress();
        RuntimeException error = model.takeError();
        if (error != null) {
            showError(error);
            if (!model.generated) {
                finish();
            }
            return;
        }
        if (model.saveCompleted) {
            model.saveCompleted = false;
            int msgRes = model.savedAsImage ? R.string.qr_saved_image : R.string.qr_saved_file;
            Toast.makeText(this, msgRes, Toast.LENGTH_LONG).show();
        }
        if (model.generated) {
            renderPage();
        }
    }

    private void renderPage() {
        int total = model.pageCount();
        if (total > 1) {
            binding.qrPageText.setText(getString(R.string.qr_page_indicator,
                    model.currentPage + 1, total));
            binding.pagerRow.setVisibility(View.VISIBLE);
            binding.prevButton.setEnabled(model.currentPage > 0);
            binding.nextButton.setEnabled(model.currentPage + 1 < total);
        } else {
            binding.qrPageText.setText(getString(R.string.qr_export_account_count, model.accountCount));
            binding.pagerRow.setVisibility(View.GONE);
        }

        Bitmap bitmap = model.currentBitmap();
        if (bitmap != null && !bitmap.isRecycled()) {
            binding.qrCard.setVisibility(View.VISIBLE);
            binding.qrUnavailableText.setVisibility(View.GONE);
            binding.qrImageView.setImageBitmap(bitmap);
            binding.saveQrButton.setEnabled(true);
        } else {
            binding.qrImageView.setImageDrawable(null);
            binding.qrCard.setVisibility(View.GONE);
            binding.qrUnavailableText.setVisibility(View.VISIBLE);
            binding.qrUnavailableText.setText(model.format == ExportRequest.Format.GOOGLE
                    ? R.string.qr_too_large_google : R.string.qr_too_large_json);
            binding.saveQrButton.setEnabled(false);
        }
        binding.saveFileButton.setEnabled(model.hasFile());
    }

    private void onDestinationChosen(@Nullable Uri uri) {
        if (!model.destinationChosen(app(), uri) && uri != null) {
            Toast.makeText(this, R.string.qr_save_interrupted, Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("hadSnapshot", model.generated || model.hasPendingSave());
        state.putInt("page", model.currentPage);
        super.onSaveInstanceState(state);
    }

    private void confirmDiskSave(boolean asImage) {
        if (model.isBusy() || model.hasPendingSave()) {
            return;
        }
        int messageRes = model.format == ExportRequest.Format.GOOGLE
                ? (asImage ? R.string.export_risk_google_qr_save : R.string.export_risk_google_message)
                : (asImage ? R.string.export_risk_json_qr_save : R.string.export_risk_totp_cli_message);
        confirmDialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.export_risk_title)
                .setMessage(messageRes)
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.export_risk_confirm, (d, w) -> {
                    model.prepareSave(asImage);
                    if (!model.hasPendingSave()) {
                        return;
                    }
                    if (asImage) {
                        String suffix = model.pageCount() > 1
                                ? "-" + (model.currentPage + 1) : "";
                        String prefix = model.format == ExportRequest.Format.GOOGLE
                                ? "codepop-google-qr" : "codepop-json-qr";
                        savePngLauncher.launch(defaultFileName(prefix + suffix, "png"));
                    } else if (model.format == ExportRequest.Format.GOOGLE) {
                        saveTextLauncher.launch(defaultFileName("codepop-google-migration", "txt"));
                    } else {
                        saveJsonLauncher.launch(defaultFileName("codepop-totp-cli", "json"));
                    }
                })
                .setOnDismissListener(d -> confirmDialog = null)
                .show();
    }

    private void showError(RuntimeException error) {
        String message;
        if (error instanceof AccountExportOperations.ExportSecretException) {
            AccountExportOperations.ExportSecretException ex = (AccountExportOperations.ExportSecretException) error;
            String name = AccountDisplayNames.format(this, ex.issuer, ex.label);
            message = getString(R.string.export_secret_aborted,
                    name, UiErrorMessages.forSecret(this, ex.cause.getReason()));
        } else if (error instanceof TransferDocumentIo.Failure) {
            message = getString(R.string.transfer_write_failed);
        } else if (error instanceof TransferException) {
            message = UiErrorMessages.forTransfer(this, (TransferException) error);
        } else if (error instanceof StorageException) {
            message = UiErrorMessages.forStorage(this, (StorageException) error);
        } else {
            message = getString(R.string.error_storage_generic);
        }
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private void showProgress() {
        dismissProgress();
        progressDialog = new MaterialAlertDialogBuilder(this)
                .setMessage(R.string.transfer_working)
                .setCancelable(false)
                .create();
        progressDialog.show();
    }

    private void dismissProgress() {
        if (progressDialog != null) {
            progressDialog.dismiss();
            progressDialog = null;
        }
    }

    private static String defaultFileName(String prefix, String extension) {
        String date = new SimpleDateFormat("yyyyMMdd", Locale.US).format(new Date());
        return prefix + "-" + date + "." + extension;
    }

    @Override
    protected void onDestroy() {
        dismissProgress();
        model.detach();
        binding.qrImageView.setImageDrawable(null);
        super.onDestroy();
    }
}
