package com.example.codepop.ui.transfer;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.View;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.lifecycle.ViewModelProvider;
import androidx.recyclerview.widget.ConcatAdapter;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.SearchText;
import com.example.codepop.application.transfer.AccountImportOperations;
import com.example.codepop.application.transfer.ImportCategoryValidator;
import com.example.codepop.application.transfer.ImportDecoder;
import com.example.codepop.application.transfer.ImportEntryDraft;
import com.example.codepop.application.transfer.ImportSession;
import com.example.codepop.application.transfer.QrScanSession;
import com.example.codepop.databinding.ActivityImportBinding;
import com.example.codepop.databinding.ItemImportHeaderBinding;
import com.example.codepop.storage.StorageException;
import com.example.codepop.transfer.TransferException;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.TransferDocumentIo;
import com.example.codepop.ui.common.UiErrorMessages;
import com.example.codepop.ui.qr.QrScanActivity;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.textfield.TextInputEditText;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** User-confirmed import workbench supporting CPBK v1, totp_cli JSON, and Google migration URIs. */
public final class ImportActivity extends SecureActivity {
    private ActivityImportBinding binding;
    private ItemImportHeaderBinding header;
    private ImportViewModel model;
    private ImportEntryAdapter adapter;
    private AlertDialog progressDialog;
    private AlertDialog passwordDialog;

    private ImportSession.Format selectedFormat = ImportSession.Format.CPBK_V1;
    private ImportSession session;
    private AccountCatalog existingCatalog = new AccountCatalog(
            Collections.emptyList(), Collections.emptyList(), Collections.emptyList());

    private final ActivityResultLauncher<String[]> openFileLauncher =
            registerForActivityResult(new ActivityResultContracts.OpenDocument(), this::onFileSelected);
    private final ActivityResultLauncher<Intent> scanQrLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (result.getResultCode() != RESULT_OK || result.getData() == null) {
                    return;
                }
                ArrayList<String> texts = result.getData().getStringArrayListExtra(QrScanActivity.EXTRA_RESULTS);
                if (texts == null || texts.isEmpty()) {
                    return;
                }
                String joined = TextUtils.join("\n", texts);
                model.read(app(), null, joined.getBytes(StandardCharsets.UTF_8), new char[0]);
            });

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        model = new ViewModelProvider(this).get(ImportViewModel.class);
        if (savedInstanceState != null && model.session == null) {
            model.format = ImportSession.Format.valueOf(savedInstanceState.getString("format", "CPBK_V1"));
            String source = savedInstanceState.getString("pendingSource");
            model.pendingSource = source == null ? null : Uri.parse(source);
        }
        selectedFormat = model.format;
        binding = ActivityImportBinding.inflate(getLayoutInflater());
        header = ItemImportHeaderBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(R.string.import_title);
        }
        binding.toolbar.setNavigationOnClickListener(v -> handleBack());
        applyBottomInsetPadding(binding.sourceScrollView, true);
        applyBottomInsetPadding(binding.reviewBottomBar, false);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBack();
            }
        });

        adapter = new ImportEntryAdapter(new ImportEntryAdapter.Listener() {
            @Override
            public void onToggleSelected(int position, ImportEntryDraft entry, boolean selected) {
                handleEntryToggle(position, entry, selected);
            }

            @Override
            public void onEditEntry(int position, ImportEntryDraft entry) {
                showEntryEditDialog(position, entry);
            }
        });
        binding.importRecyclerView.setLayoutManager(new LinearLayoutManager(this));
        binding.importRecyclerView.setAdapter(new ConcatAdapter(
                new TransferHeaderAdapter(header.getRoot()), adapter));
        header.importSearchInput.addTextChangedListener(new SimpleTextWatcher(this::refreshReviewState));

        setupFormatStep();
        setupReviewStep();
    }

    private void setupFormatStep() {
        binding.formatToggleGroup.addOnButtonCheckedListener((group, checkedId, isChecked) -> {
            if (!isChecked) {
                return;
            }
            if (checkedId == R.id.btnFormatTotpCli) {
                selectedFormat = ImportSession.Format.TOTP_CLI_JSON;
            } else if (checkedId == R.id.btnFormatGoogle) {
                selectedFormat = ImportSession.Format.GOOGLE_MIGRATION;
            } else {
                selectedFormat = ImportSession.Format.CPBK_V1;
            }
            model.format = selectedFormat;
            updateFormatPanels();
        });
        binding.formatToggleGroup.check(selectedFormat == ImportSession.Format.CPBK_V1
                ? R.id.btnFormatCpbk : selectedFormat == ImportSession.Format.TOTP_CLI_JSON
                ? R.id.btnFormatTotpCli : R.id.btnFormatGoogle);
        updateFormatPanels();

        binding.chooseFileButton.setOnClickListener(v -> {
            if (selectedFormat == ImportSession.Format.CPBK_V1) {
                char[] check = SensitiveInputs.readChars(binding.passwordInput);
                boolean empty = check.length == 0;
                Arrays.fill(check, '\0');
                if (empty) {
                    binding.passwordLayout.setError(getString(R.string.import_password_required));
                    return;
                }
                binding.passwordLayout.setError(null);
            }
            openFileLauncher.launch(new String[] {"*/*"});
        });

        binding.scanQrButton.setOnClickListener(v -> {
            scanQrLauncher.launch(QrScanActivity.createIntent(this,
                    selectedFormat == ImportSession.Format.GOOGLE_MIGRATION
                            ? QrScanSession.Format.GOOGLE
                            : QrScanSession.Format.JSON));
        });

        binding.parseTextButton.setOnClickListener(v -> {
            String raw = binding.textPasteInput.getText() == null
                    ? "" : binding.textPasteInput.getText().toString().trim();
            if (raw.isEmpty()) {
                Toast.makeText(this, R.string.import_text_required, Toast.LENGTH_SHORT).show();
                return;
            }
            SensitiveInputs.clearInput(binding.textPasteInput);
            model.read(app(), null, raw.getBytes(StandardCharsets.UTF_8), new char[0]);
        });
    }

    private void updateFormatPanels() {
        binding.passwordLayout.setError(null);
        binding.chooseFileButton.setVisibility(View.VISIBLE);
        switch (selectedFormat) {
            case TOTP_CLI_JSON:
                binding.formatDescText.setText(R.string.import_format_totp_cli_desc);
                binding.chooseFileButton.setText(R.string.import_choose_json_file);
                binding.scanQrButton.setVisibility(View.VISIBLE);
                binding.passwordLayout.setVisibility(View.GONE);
                binding.textPastePanel.setVisibility(View.VISIBLE);
                binding.textPasteLayout.setHint(getString(R.string.import_paste_json_hint));
                binding.textPasteLayout.setHelperText(null);
                break;
            case GOOGLE_MIGRATION:
                binding.formatDescText.setText(R.string.import_format_google_desc);
                binding.chooseFileButton.setText(R.string.import_choose_google_file);
                binding.scanQrButton.setVisibility(View.VISIBLE);
                binding.passwordLayout.setVisibility(View.GONE);
                binding.textPastePanel.setVisibility(View.VISIBLE);
                binding.textPasteLayout.setHint(getString(R.string.import_google_uri_hint));
                binding.textPasteLayout.setHelperText(getString(R.string.import_google_uri_helper));
                break;
            case CPBK_V1:
            default:
                binding.formatDescText.setText(R.string.import_format_cpbk_desc);
                binding.chooseFileButton.setText(R.string.import_choose_backup_file);
                binding.scanQrButton.setVisibility(View.GONE);
                binding.passwordLayout.setVisibility(View.VISIBLE);
                binding.textPastePanel.setVisibility(View.GONE);
                break;
        }
    }

    private void onFileSelected(@Nullable Uri uri) {
        if (uri == null) {
            return;
        }
        char[] password = SensitiveInputs.readChars(binding.passwordInput);
        SensitiveInputs.clearInput(binding.passwordInput);
        if (model.format == ImportSession.Format.CPBK_V1 && password.length == 0) {
            model.pendingSource = uri;
            promptBackupPassword();
            return;
        }
        model.read(app(), uri, null, password);
    }

    @Override
    protected void onStart() {
        super.onStart();
        model.attach(this::renderTaskState);
    }

    @Override
    protected void onStop() {
        model.detach();
        dismissProgress();
        if (passwordDialog != null) {
            passwordDialog.dismiss();
        }
        super.onStop();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putString("format", model.format.name());
        state.putString("pendingSource", model.pendingSource == null ? null : model.pendingSource.toString());
        super.onSaveInstanceState(state);
    }

    private void renderTaskState() {
        if (model.isBusy()) {
            showProgress(model.busyMessageRes);
            return;
        }
        dismissProgress();
        if (model.pendingSource != null && passwordDialog == null) {
            promptBackupPassword();
        }
        RuntimeException error = model.takeError();
        if (error != null) {
            showError(error);
        }
        if (model.summary != null) {
            AccountImportOperations.ImportSummary summary = model.summary;
            new MaterialAlertDialogBuilder(this)
                    .setTitle(R.string.import_done_title)
                    .setMessage(getString(R.string.import_done_message, summary.createdAccounts,
                            summary.overwrittenAccounts, summary.skippedEntries,
                            summary.createdGroups, summary.createdTags))
                    .setCancelable(false)
                    .setPositiveButton(R.string.action_done, (d, w) -> finish())
                    .show();
            return;
        }
        session = model.session;
        if (session != null && session.getEntries().isEmpty()) {
            model.discard();
            session = null;
            Toast.makeText(this, R.string.import_entries_empty, Toast.LENGTH_LONG).show();
        }
        binding.sourceScrollView.setVisibility(session == null ? View.VISIBLE : View.GONE);
        binding.reviewContainer.setVisibility(session == null ? View.GONE : View.VISIBLE);
        if (session != null) {
            existingCatalog = model.catalog;
            updateBatchWarningsCard();
            renderCategoryConflicts();
            refreshReviewState();
        }
    }

    private void updateBatchWarningsCard() {
        if (session == null || session.getBatchNotes().isEmpty()) {
            header.reviewBatchWarningsCard.setVisibility(View.GONE);
        } else {
            header.reviewBatchWarningsCard.setVisibility(View.VISIBLE);
            header.reviewBatchWarningsText.setText(TransferUiHelpers.batchNotes(this, session.getBatchNotes()));
        }
    }

    private void promptBackupPassword() {
        TextInputEditText input = new TextInputEditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setHint(R.string.import_password_hint);
        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.import_password_hint)
                .setView(input)
                .setNegativeButton(R.string.action_cancel, (d, w) -> model.pendingSource = null)
                .setPositiveButton(R.string.action_confirm, null)
                .create();
        passwordDialog = dialog;
        dialog.setOnCancelListener(d -> model.pendingSource = null);
        dialog.setOnDismissListener(d -> {
            SensitiveInputs.clearInput(input);
            passwordDialog = null;
        });
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            char[] password = SensitiveInputs.readChars(input);
            if (password.length == 0) {
                input.setError(getString(R.string.import_password_required));
                return;
            }
            Uri source = model.pendingSource;
            model.pendingSource = null;
            dialog.dismiss();
            model.read(app(), source, null, password);
        }));
        dialog.show();
        focusAndShowKeyboard(dialog, input);
    }

    private void setupReviewStep() {
        header.applyDefaultsButton.setOnClickListener(v -> {
            if (session == null) {
                return;
            }
            int updated = session.applyStandardDefaultsToMissing(false);
            Toast.makeText(this, getString(R.string.import_apply_defaults_done, updated),
                    Toast.LENGTH_SHORT).show();
            refreshReviewState();
        });

        header.selectValidButton.setOnClickListener(v -> {
            if (session == null) {
                return;
            }
            for (ImportEntryDraft entry : session.getEntries()) {
                if (entry.blockingIssue() == ImportEntryDraft.Issue.NONE && !entry.isIdConflict()) {
                    entry.selected = true;
                }
            }
            refreshReviewState();
        });

        header.selectNoneButton.setOnClickListener(v -> {
            if (session == null) {
                return;
            }
            for (ImportEntryDraft entry : session.getEntries()) {
                entry.selected = false;
            }
            refreshReviewState();
        });

        header.bulkGroupButton.setOnClickListener(v -> showBulkGroupDialog());
        header.bulkTagButton.setOnClickListener(v -> showBulkTagDialog());
        binding.commitImportButton.setOnClickListener(v -> commitImport());
    }

    private void renderCategoryConflicts() {
        new ImportCategoryConflictView(this, header, session, existingCatalog,
                this::refreshReviewState).render();
    }

    private void handleEntryToggle(int position, ImportEntryDraft entry, boolean selected) {
        if (selected && entry.blockingIssue() != ImportEntryDraft.Issue.NONE) {
            adapter.notifyItemChanged(position);
            Toast.makeText(this,
                    entry.hasUnfixableSourceIssue()
                            ? R.string.import_edit_cannot_select_unfixable
                            : R.string.import_edit_cannot_select,
                    Toast.LENGTH_SHORT).show();
            return;
        }
        if (selected && entry.isIdConflict()
                && entry.conflictResolution == ImportEntryDraft.ConflictResolution.SKIP) {
            adapter.notifyItemChanged(position);
            showEntryEditDialog(position, entry);
            return;
        }
        entry.selected = selected;
        refreshReviewState();
    }

    private void refreshReviewState() {
        if (session == null) {
            return;
        }
        int missing = session.countMissingStandardDefaults();
        if (missing > 0) {
            header.missingDefaultsCard.setVisibility(View.VISIBLE);
            header.missingDefaultsTitle.setText(getString(R.string.import_missing_defaults_title, missing));
        } else {
            header.missingDefaultsCard.setVisibility(View.GONE);
        }

        List<ImportEntryDraft> visible = new ArrayList<>();
        String keyword = SearchText.normalize(header.importSearchInput.getText().toString());
        String[] terms = keyword.isEmpty() ? new String[0] : keyword.split(" ");
        Map<UUID, String> names = buildDisplayGroupNames();
        Map<UUID, String> tags = categoryPicker().names(false);
        for (ImportEntryDraft entry : session.getEntries()) {
            StringBuilder text = new StringBuilder(entry.issuer).append(' ').append(entry.label)
                    .append(' ').append(entry.note).append(' ').append(names.getOrDefault(entry.groupId, ""));
            entry.tagIds.forEach(id -> text.append(' ').append(tags.getOrDefault(id, "")));
            String haystack = SearchText.normalize(text.toString());
            boolean matched = true;
            for (String term : terms) {
                if (!haystack.contains(term)) {
                    matched = false;
                    break;
                }
            }
            if (matched) {
                visible.add(entry);
            }
        }
        adapter.submit(visible, names);
        refreshSummaryBar();
    }

    private void refreshSummaryBar() {
        if (session == null) {
            return;
        }
        int createCount = 0;
        int overwriteCount = 0;
        int skipCount = 0;
        int blockedCount = session.countSelectedBlocked();
        for (ImportEntryDraft entry : session.getEntries()) {
            if (!entry.selected || entry.conflictResolution == ImportEntryDraft.ConflictResolution.SKIP) {
                skipCount++;
            } else if (entry.conflictResolution == ImportEntryDraft.ConflictResolution.OVERWRITE
                    && entry.isIdConflict()) {
                overwriteCount++;
            } else {
                createCount++;
            }
        }
        String summary = getString(R.string.import_summary_bar, createCount, overwriteCount, skipCount);
        if (blockedCount > 0) {
            summary += getString(R.string.import_summary_blocked, blockedCount);
        }
        if (!ImportCategoryValidator.isValid(session, existingCatalog)) {
            summary += getString(R.string.import_categories_pending);
        }
        binding.reviewSummaryText.setText(summary);
        binding.commitImportButton.setEnabled((createCount + overwriteCount) > 0 && blockedCount == 0
                && ImportCategoryValidator.isValid(session, existingCatalog));
    }

    private Map<UUID, String> buildDisplayGroupNames() {
        return categoryPicker().names(true);
    }

    private void showBulkGroupDialog() {
        showBulkClassification(true);
    }

    private void showBulkTagDialog() {
        showBulkClassification(false);
    }

    private void showBulkClassification(boolean groups) {
        if (session == null || countCheckedEntries() == 0) {
            Toast.makeText(this, R.string.import_bulk_need_selection, Toast.LENGTH_SHORT).show();
            return;
        }
        categoryPicker().show(groups, Collections.emptySet(), chosen -> {
            for (ImportEntryDraft entry : session.getEntries()) {
                if (entry.selected && entry.conflictResolution != ImportEntryDraft.ConflictResolution.SKIP) {
                    if (groups) {
                        entry.groupId = chosen.isEmpty() ? null : chosen.iterator().next();
                    } else {
                        entry.tagIds.addAll(chosen);
                    }
                }
            }
            refreshReviewState();
        });
    }

    private int countCheckedEntries() {
        if (session == null) {
            return 0;
        }
        int count = 0;
        for (ImportEntryDraft entry : session.getEntries()) {
            if (entry.selected && entry.conflictResolution != ImportEntryDraft.ConflictResolution.SKIP) {
                count++;
            }
        }
        return count;
    }

    private void showEntryEditDialog(int position, ImportEntryDraft entry) {
        new ImportEntryEditor(this, categoryPicker(), this::refreshReviewState).show(entry);
    }

    private ImportCategoryPicker categoryPicker() {
        return new ImportCategoryPicker(this, session, existingCatalog);
    }

    private void commitImport() {
        if (model.isBusy() || session == null || session.countSelected() == 0
                || session.countSelectedBlocked() > 0
                || !ImportCategoryValidator.isValid(session, existingCatalog)) {
            return;
        }
        model.commit(app());
    }

    private void handleBack() {
        if (model.isBusy()) {
            return;
        }
        if (session != null && binding.reviewContainer.getVisibility() == View.VISIBLE) {
            new MaterialAlertDialogBuilder(this)
                    .setTitle(R.string.import_discard_title)
                    .setMessage(R.string.import_discard_message)
                    .setNegativeButton(R.string.action_cancel, null)
                    .setPositiveButton(R.string.import_discard_confirm, (d, w) -> {
                        closeSession();
                        binding.reviewContainer.setVisibility(View.GONE);
                        binding.sourceScrollView.setVisibility(View.VISIBLE);
                    })
                    .show();
            return;
        }
        finish();
    }

    private void showError(RuntimeException error) {
        String message;
        if (error instanceof ImportDecoder.LineException) {
            ImportDecoder.LineException line =
                    (ImportDecoder.LineException) error;
            message = getString(R.string.import_google_file_error_line, line.line,
                    UiErrorMessages.forTransfer(this, line.problem));
        } else if (error instanceof TransferDocumentIo.Failure) {
            message = getString(R.string.transfer_read_failed);
        } else if (error instanceof TransferException) {
            message = UiErrorMessages.forTransfer(this, (TransferException) error);
        } else if (error instanceof StorageException) {
            message = UiErrorMessages.forStorage(this, (StorageException) error);
        } else {
            message = getString(R.string.error_storage_generic);
        }
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }

    private void showProgress(int messageRes) {
        dismissProgress();
        progressDialog = new MaterialAlertDialogBuilder(this)
                .setMessage(messageRes)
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

    private void closeSession() {
        if (session != null) {
            model.discard();
            session = null;
        }
    }

    @Override
    protected void onDestroy() {
        dismissProgress();
        model.detach();
        SensitiveInputs.clearInput(binding.passwordInput);
        SensitiveInputs.clearInput(binding.textPasteInput);
        super.onDestroy();
    }

}
