package com.example.codepop.ui.qr;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleEventObserver;
import androidx.lifecycle.ViewModelProvider;

import com.example.codepop.R;
import com.example.codepop.application.transfer.QrScanSession;
import com.example.codepop.databinding.ActivityQrScanBinding;
import com.example.codepop.ui.common.SecureActivity;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/** Offline QR scanner supporting live camera preview and gallery image decoding. */
public final class QrScanActivity extends SecureActivity {
    public static final String EXTRA_MULTI_MODE = "multi_mode";
    public static final String EXTRA_RESULTS = "results";
    private static final String EXTRA_FORMAT = "scan_format";

    private static final long DUPLICATE_TOAST_INTERVAL_MS = 1800L;

    private ActivityQrScanBinding binding;
    private QrCameraController cameraController;
    private AlertDialog manageDialog;
    private boolean multiMode;
    private QrScanViewModel model;
    private QrScanSession.Format expectedFormat;
    private boolean imagePickerPending;
    private volatile boolean imagePickerActive;
    private volatile boolean managingScans;
    private long lastInvalidToastMs;
    private long lastDuplicateToastMs;

    private final AtomicBoolean completed = new AtomicBoolean(false);

    private final ActivityResultLauncher<String> cameraPermissionLauncher =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
                if (granted) {
                    startCamera();
                } else {
                    binding.cameraPermissionText.setVisibility(View.VISIBLE);
                }
            });

    private final ActivityResultLauncher<String[]> pickImageLauncher =
            registerForActivityResult(new ActivityResultContracts.OpenDocument(), this::onImagePicked);

    public static Intent createIntent(Context context, QrScanSession.Format format) {
        Intent intent = new Intent(context, QrScanActivity.class);
        intent.putExtra(EXTRA_MULTI_MODE, format == QrScanSession.Format.GOOGLE);
        intent.putExtra(EXTRA_FORMAT, format.name());
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        model = new ViewModelProvider(this).get(QrScanViewModel.class);
        expectedFormat = QrScanSession.Format.valueOf(getIntent().getStringExtra(EXTRA_FORMAT));
        binding = ActivityQrScanBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(R.string.qr_scan_title);
        }
        binding.toolbar.setNavigationOnClickListener(v -> finish());
        applyBottomInsetPadding(binding.scanBottomBar, false);

        multiMode = getIntent().getBooleanExtra(EXTRA_MULTI_MODE, false);
        imagePickerPending = savedInstanceState != null && savedInstanceState.getBoolean("imagePickerPending");
        imagePickerActive = imagePickerPending || model.isBusy() || model.imageFinished;
        if (savedInstanceState != null && savedInstanceState.getBoolean("readingImage")
                && !model.isBusy() && !model.imageFinished) {
            Toast.makeText(this, R.string.qr_image_read_failed, Toast.LENGTH_LONG).show();
        }
        if (savedInstanceState != null && savedInstanceState.getInt("scannedCount") > 0 && model.session.size() == 0) {
            Toast.makeText(this, R.string.qr_scan_restarted, Toast.LENGTH_LONG).show();
        }
        cameraController = new QrCameraController(this, this, binding.previewView,
                () -> !completed.get() && !imagePickerActive && !managingScans,
                new QrCameraController.Listener() {
                    @Override
                    public void onReady(boolean flashAvailable) {
                        binding.torchButton.setVisibility(flashAvailable ? View.VISIBLE : View.GONE);
                    }

                    @Override
                    public void onUnavailable() {
                        binding.cameraPermissionText.setText(R.string.qr_camera_unavailable);
                        binding.cameraPermissionText.setVisibility(View.VISIBLE);
                    }

                    @Override
                    public void onDecoded(String text) {
                        handleDecodedText(text, false);
                    }
                });
        getLifecycle().addObserver((LifecycleEventObserver) (owner, event) -> {
            if (event == Lifecycle.Event.ON_RESUME) {
                renderImageState();
            }
        });

        if (multiMode) {
            binding.scanHintText.setText(R.string.qr_scan_hint_multi);
            binding.scannedCountChip.setVisibility(View.VISIBLE);
            binding.doneButton.setVisibility(View.VISIBLE);
            updateMultiUi();
            binding.scannedCountChip.setOnClickListener(v -> showScannedDocuments());
            binding.doneButton.setOnClickListener(v -> returnResults());
        }

        binding.pickImageButton.setOnClickListener(v -> {
            imagePickerPending = true;
            imagePickerActive = true;
            pickImageLauncher.launch(new String[] {"image/*"});
        });
        binding.torchButton.setOnClickListener(v -> toggleTorch());

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
            startCamera();
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA);
        }
    }

    private void startCamera() {
        binding.cameraPermissionText.setVisibility(View.GONE);
        cameraController.start();
    }

    private void onImagePicked(@Nullable Uri uri) {
        imagePickerPending = false;
        if (uri == null || completed.get()) {
            imagePickerActive = false;
            return;
        }
        imagePickerActive = true;
        model.readImage(app(), uri);
    }

    @Override
    protected void onStart() {
        super.onStart();
        model.attach(this::renderImageState);
    }

    @Override
    protected void onStop() {
        model.detach();
        if (manageDialog != null) {
            manageDialog.dismiss();
            manageDialog = null;
        }
        super.onStop();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putInt("scannedCount", model.session.size());
        state.putBoolean("imagePickerPending", imagePickerPending);
        state.putBoolean("readingImage", model.isBusy());
        super.onSaveInstanceState(state);
    }

    private void renderImageState() {
        if (!getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
            return;
        }
        RuntimeException failure = model.takeError();
        if (failure != null) {
            imagePickerActive = false;
            Toast.makeText(this, R.string.qr_image_read_failed, Toast.LENGTH_LONG).show();
        }
        if (model.imageFinished) {
            String decoded = model.decodedImage;
            model.decodedImage = null;
            model.imageFinished = false;
            imagePickerActive = false;
            if (decoded == null || decoded.isEmpty()) {
                Toast.makeText(this, R.string.qr_not_found_in_image, Toast.LENGTH_LONG).show();
            } else {
                handleDecodedText(decoded, true);
            }
        }
    }

    private void showScannedDocuments() {
        if (model.session.size() == 0) {
            return;
        }
        managingScans = true;
        List<String> documents = model.session.documents();
        String[] names = new String[documents.size()];
        for (int i = 0; i < names.length; i++) {
            names[i] = getString(R.string.qr_remove_scanned_item, i + 1);
        }
        manageDialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.qr_manage_scanned)
                .setItems(names, (d, which) -> {
                    model.session.remove(documents.get(which));
                    updateMultiUi();
                })
                .setNegativeButton(R.string.action_close, null)
                .setOnDismissListener(dialog -> {
                    managingScans = false;
                    manageDialog = null;
                })
                .show();
    }

    private void handleDecodedText(String text, boolean fromImage) {
        if (completed.get() || isFinishing() || isDestroyed() || model.isBusy()
                || !getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)
                || (!fromImage && (imagePickerActive || managingScans))) {
            return;
        }
        QrScanSession.Result result = model.session.add(text, expectedFormat);
        if (result == QrScanSession.Result.INVALID || result == QrScanSession.Result.FULL) {
            long now = android.os.SystemClock.elapsedRealtime();
            if (fromImage || now - lastInvalidToastMs > DUPLICATE_TOAST_INTERVAL_MS) {
                lastInvalidToastMs = now;
                Toast.makeText(this, result == QrScanSession.Result.INVALID
                        ? R.string.qr_wrong_format : R.string.qr_scan_limit, Toast.LENGTH_LONG).show();
            }
            return;
        }
        if (!multiMode && result == QrScanSession.Result.ADDED) {
            returnResults();
            return;
        }
        if (result == QrScanSession.Result.ADDED) {
            updateMultiUi();
            Toast.makeText(this, getString(R.string.qr_scanned_added, model.session.size()), Toast.LENGTH_SHORT).show();
        } else {
            long now = android.os.SystemClock.elapsedRealtime();
            if (fromImage || now - lastDuplicateToastMs > DUPLICATE_TOAST_INTERVAL_MS) {
                lastDuplicateToastMs = now;
                Toast.makeText(this, R.string.qr_scanned_duplicate, Toast.LENGTH_SHORT).show();
            }
        }
    }

    private void updateMultiUi() {
        int count = model.session.size();
        binding.scannedCountChip.setText(count == 0
                ? getString(R.string.qr_scanned_count_empty)
                : getString(R.string.qr_scanned_count, count));
        binding.scannedCountChip.setClickable(count > 0);
        binding.doneButton.setEnabled(count > 0);
    }

    private void returnResults() {
        completed.set(true);
        Intent data = new Intent();
        data.putStringArrayListExtra(EXTRA_RESULTS, new ArrayList<>(model.session.documents()));
        setResult(RESULT_OK, data);
        finish();
    }

    private void toggleTorch() {
        binding.torchButton.setText(cameraController.toggleTorch()
                ? R.string.qr_torch_off : R.string.qr_torch_on);
    }

    @Override
    protected void onDestroy() {
        model.detach();
        cameraController.close();
        super.onDestroy();
    }
}
