package com.example.codepop.ui.transfer;

import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.lifecycle.ViewModelProvider;
import androidx.recyclerview.widget.LinearLayoutManager;

import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.GroupFilter;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.transfer.AccountExportOperations;
import com.example.codepop.application.transfer.ExportRequest;
import com.example.codepop.databinding.ActivityExportBinding;
import com.example.codepop.databinding.DialogExportPasswordBinding;
import com.example.codepop.databinding.ItemFilterChipBinding;
import com.example.codepop.storage.StorageException;
import com.example.codepop.transfer.TransferException;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.UiErrorMessages;
import com.example.codepop.ui.home.FilterSheetDialog;
import com.google.android.material.chip.Chip;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.textfield.TextInputEditText;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Account export screen separating encrypted CPBK v1 backup from plaintext formats. */
public final class ExportActivity extends SecureActivity {
    private static final int FILTER_ALL = 0;
    private static final int FILTER_UNGROUPED = 1;
    private static final int FILTER_GROUP = 2;

    private ActivityExportBinding binding;
    private ExportViewModel model;
    private AlertDialog passwordDialog;
    private ExportAccountAdapter adapter;
    private AlertDialog progressDialog;

    private AccountCatalog catalog = new AccountCatalog(
            Collections.emptyList(), Collections.emptyList(), Collections.emptyList());
    private List<TotpAccount> filteredAccounts = Collections.emptyList();
    private Set<UUID> selectedIds;

    private int filterMode = FILTER_ALL;
    private UUID filterGroupId;

    private final ActivityResultLauncher<String> createBackupLauncher =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("application/octet-stream"),
                    this::onBackupDestinationChosen);
    private final ActivityResultLauncher<String> createJsonLauncher =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("application/json"),
                    this::onTotpCliDestinationChosen);
    private final ActivityResultLauncher<String> createGoogleTextLauncher =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("text/plain"),
                    this::onGoogleTextDestinationChosen);

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        model = new ViewModelProvider(this).get(ExportViewModel.class);
        restoreState(savedInstanceState);
        selectedIds = model.selectedIds;
        filterMode = model.filterMode;
        filterGroupId = model.filterGroupId;
        binding = ActivityExportBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(R.string.export_title);
        }
        binding.toolbar.setNavigationOnClickListener(v -> finish());
        applyBottomInsetPadding(binding.exportActionsPanel, false);

        adapter = new ExportAccountAdapter((accountId, checked) -> {
            if (checked) {
                selectedIds.add(accountId);
            } else {
                selectedIds.remove(accountId);
            }
            updateCountText();
        });
        binding.exportRecyclerView.setLayoutManager(new LinearLayoutManager(this));
        binding.exportRecyclerView.setAdapter(adapter);

        binding.selectFilteredButton.setOnClickListener(v -> {
            for (TotpAccount account : filteredAccounts) {
                selectedIds.add(account.getId());
            }
            refreshList();
        });
        binding.clearSelectionButton.setOnClickListener(v -> {
            selectedIds.clear();
            refreshList();
        });

        binding.exportBackupButton.setOnClickListener(v -> {
            if (requireSelection()) {
                showPasswordDialog();
            }
        });
        binding.exportTotpCliButton.setOnClickListener(v -> {
            if (requireSelection()) {
                showPlaintextRiskDialog(R.string.export_risk_totp_cli_message,
                        () -> {
                            setRequest(ExportRequest.Format.JSON, 0, null);
                            createJsonLauncher.launch(defaultFileName("codepop-totp-cli", "json"));
                        });
            }
        });
        binding.exportGoogleButton.setOnClickListener(v -> {
            if (requireSelection()) {
                showPlaintextRiskDialog(R.string.export_risk_google_message, this::startGoogleExportFlow);
            }
        });

        binding.exportSearchInput.setText(model.keyword);
        binding.exportSearchInput.addTextChangedListener(new SimpleTextWatcher(() -> {
            model.keyword = binding.exportSearchInput.getText().toString();
            refreshList();
        }));
        binding.tagFilterButton.setOnClickListener(v -> showTagFilter());
        model.load(app());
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

    private void renderTaskState() {
        if (model.busy) {
            showProgress(model.busyMessageRes);
            return;
        }
        dismissProgress();
        if (model.error != null) {
            RuntimeException failure = model.error;
            model.error = null;
            showError(failure);
        }
        if (model.catalog != null && catalog != model.catalog) {
            catalog = model.catalog;
            buildGroupFilterChips();
            refreshList();
        }
        if (model.destination != null && model.request != null
                && model.request.needsPassword() && passwordDialog == null) {
            showPasswordDialog();
        } else if (model.destination != null && model.request != null
                && !model.request.needsPassword()) {
            model.export(app(), model.destination);
            return;
        }
        if (model.completed != null) {
            String message = model.completedFormat == ExportRequest.Format.GOOGLE
                    ? getString(R.string.export_google_success, model.completed[0], model.completed[1])
                    : getString(R.string.export_success, model.completed[0]);
            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
            model.completed = null;
            model.completedFormat = null;
        }
    }

    private void setRequest(ExportRequest.Format format,
            int batchSize, char[] password) {
        Collection<UUID> ids = model.request == null ? selectedIds : model.request.accountIds;
        ExportRequest next =
                new ExportRequest(format, ids, batchSize, password);
        if (model.request != null) {
            model.request.close();
        }
        model.request = next;
    }

    private void restoreState(@Nullable Bundle state) {
        if (state == null || model.selectionInitialized) {
            return;
        }
        model.selectionInitialized = true;
        for (String id : state.getStringArrayList("selection")) {
            model.selectedIds.add(UUID.fromString(id));
        }
        model.keyword = state.getString("keyword", "");
        model.filterMode = state.getInt("filterMode");
        String group = state.getString("filterGroup");
        model.filterGroupId = group == null ? null : UUID.fromString(group);
        for (String id : state.getStringArrayList("filterTags")) {
            model.filterTags.add(UUID.fromString(id));
        }
        String tagMatch = state.getString("filterTagMatch", AccountQuery.TagMatch.ALL.name());
        model.filterTagMatch = AccountQuery.TagMatch.ANY.name().equals(tagMatch)
                ? AccountQuery.TagMatch.ANY : AccountQuery.TagMatch.ALL;
        String destination = state.getString("requestDestination");
        model.destination = destination == null ? null : Uri.parse(destination);
        String format = state.getString("requestFormat");
        if (format != null) {
            List<UUID> ids = new ArrayList<>();
            for (String id : state.getStringArrayList("requestIds")) {
                ids.add(UUID.fromString(id));
            }
            model.request = new ExportRequest(
                    ExportRequest.Format.valueOf(format),
                    ids, state.getInt("requestBatch"), null);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putStringArrayList("selection", stringIds(selectedIds));
        state.putString("keyword", model.keyword);
        state.putInt("filterMode", filterMode);
        state.putString("filterGroup", filterGroupId == null ? null : filterGroupId.toString());
        state.putStringArrayList("filterTags", stringIds(model.filterTags));
        state.putString("filterTagMatch", model.filterTagMatch.name());
        if (model.request != null) {
            state.putString("requestDestination", model.destination == null ? null : model.destination.toString());
            state.putString("requestFormat", model.request.format.name());
            state.putStringArrayList("requestIds", stringIds(model.request.accountIds));
            state.putInt("requestBatch", model.request.batchSize);
        }
        super.onSaveInstanceState(state);
    }

    private static ArrayList<String> stringIds(Collection<UUID> ids) {
        ArrayList<String> strings = new ArrayList<>();
        ids.forEach(id -> strings.add(id.toString()));
        return strings;
    }

    private void showTagFilter() {
        FilterSheetDialog.showTagFilter(this, catalog, model.filterTags, model.filterTagMatch,
                new FilterSheetDialog.OnTagFilterListener() {
                    @Override
                    public void onApply(Set<UUID> tagIds, AccountQuery.TagMatch match) {
                        model.filterTags.clear();
                        model.filterTags.addAll(tagIds);
                        model.filterTagMatch = match;
                        refreshList();
                    }

                    @Override
                    public void onReset() {
                        model.filterTags.clear();
                        model.filterTagMatch = AccountQuery.TagMatch.ALL;
                        refreshList();
                    }
                });
    }

    private void buildGroupFilterChips() {
        binding.groupFilterChips.setOnCheckedStateChangeListener(null);
        binding.groupFilterChips.removeAllViews();

        Chip allChip = createChip(getString(R.string.group_all));
        allChip.setChecked(filterMode == FILTER_ALL);
        allChip.setOnClickListener(v -> {
            filterMode = FILTER_ALL;
            filterGroupId = null;
            refreshList();
        });
        binding.groupFilterChips.addView(allChip);

        Chip ungroupedChip = createChip(getString(R.string.group_ungrouped));
        ungroupedChip.setChecked(filterMode == FILTER_UNGROUPED);
        ungroupedChip.setOnClickListener(v -> {
            filterMode = FILTER_UNGROUPED;
            filterGroupId = null;
            refreshList();
        });
        binding.groupFilterChips.addView(ungroupedChip);

        for (AccountGroup group : catalog.getOrderedGroups()) {
            Chip chip = createChip(group.getName());
            chip.setChecked(filterMode == FILTER_GROUP && group.getId().equals(filterGroupId));
            chip.setOnClickListener(v -> {
                filterMode = FILTER_GROUP;
                filterGroupId = group.getId();
                refreshList();
            });
            binding.groupFilterChips.addView(chip);
        }
    }

    private Chip createChip(String label) {
        ItemFilterChipBinding chipBinding = ItemFilterChipBinding.inflate(
                getLayoutInflater(), binding.groupFilterChips, false);
        Chip chip = chipBinding.getRoot();
        chip.setId(View.generateViewId());
        chip.setText(label);
        return chip;
    }

    private void refreshList() {
        model.filterMode = filterMode;
        model.filterGroupId = filterGroupId;
        AccountQuery.Builder query = AccountQuery.builder().keyword(model.keyword)
                .tags(model.filterTags, model.filterTagMatch);
        binding.tagFilterButton.setText(getString(R.string.transfer_tag_filter_count, model.filterTags.size()));
        if (filterMode == FILTER_UNGROUPED) {
            query.group(GroupFilter.ungrouped());
        } else if (filterMode == FILTER_GROUP && filterGroupId != null) {
            query.group(GroupFilter.inGroup(filterGroupId));
        }
        filteredAccounts = catalog.search(query.build());

        Map<UUID, String> groupNames = new HashMap<>();
        for (AccountGroup group : catalog.getOrderedGroups()) {
            groupNames.put(group.getId(), group.getName());
        }

        boolean empty = filteredAccounts.isEmpty();
        binding.exportRecyclerView.setVisibility(empty ? View.GONE : View.VISIBLE);
        binding.emptyAccountsText.setVisibility(empty ? View.VISIBLE : View.GONE);
        adapter.submit(filteredAccounts, selectedIds, groupNames);
        updateCountText();
    }

    private void updateCountText() {
        int total = catalog.getAccounts().size();
        binding.selectedCountText.setText(
                getString(R.string.export_selected_count, selectedIds.size(), total));
    }

    private boolean requireSelection() {
        if (model.busy || model.request != null) {
            return false;
        }
        if (selectedIds.isEmpty()) {
            Toast.makeText(this, R.string.export_need_selection, Toast.LENGTH_SHORT).show();
            return false;
        }
        return true;
    }

    private void showPasswordDialog() {
        DialogExportPasswordBinding form = DialogExportPasswordBinding.inflate(getLayoutInflater());
        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.export_password_title)
                .setView(form.getRoot())
                .setNegativeButton(R.string.action_cancel, (d, w) -> {
                    SensitiveInputs.clearInput(form.passwordInput);
                    SensitiveInputs.clearInput(form.confirmPasswordInput);
                    if (model.destination != null && model.request != null) {
                        model.request.close();
                        model.request = null;
                        model.destination = null;
                    }
                })
                .setPositiveButton(R.string.export_password_next, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            char[] pass = SensitiveInputs.readChars(form.passwordInput);
            char[] confirm = SensitiveInputs.readChars(form.confirmPasswordInput);
            if (pass.length == 0) {
                Arrays.fill(pass, '\0');
                Arrays.fill(confirm, '\0');
                Toast.makeText(this, R.string.export_password_empty, Toast.LENGTH_SHORT).show();
                return;
            }
            if (!Arrays.equals(pass, confirm)) {
                Arrays.fill(pass, '\0');
                Arrays.fill(confirm, '\0');
                Toast.makeText(this, R.string.export_password_mismatch, Toast.LENGTH_SHORT).show();
                return;
            }
            Arrays.fill(confirm, '\0');
            SensitiveInputs.clearInput(form.passwordInput);
            SensitiveInputs.clearInput(form.confirmPasswordInput);
            setRequest(ExportRequest.Format.BACKUP, 0, pass);
            Arrays.fill(pass, '\0');
            dialog.dismiss();
            if (model.destination != null) {
                model.export(app(), model.destination);
            } else {
                createBackupLauncher.launch(defaultFileName("codepop-backup", "cpbk"));
            }
        }));
        passwordDialog = dialog;
        dialog.setOnCancelListener(d -> {
            if (model.destination != null && model.request != null) {
                model.request.close();
                model.request = null;
                model.destination = null;
            }
        });
        dialog.setOnDismissListener(d -> {
            SensitiveInputs.clearInput(form.passwordInput);
            SensitiveInputs.clearInput(form.confirmPasswordInput);
            passwordDialog = null;
        });
        dialog.show();
        focusAndShowKeyboard(dialog, form.passwordInput);
    }

    private void onBackupDestinationChosen(@Nullable Uri uri) {
        destinationChosen(uri);
    }

    private void destinationChosen(@Nullable Uri uri) {
        if (uri == null && model.request == null) {
            return;
        }
        if (model.request == null) {
            Toast.makeText(this, R.string.export_request_lost, Toast.LENGTH_LONG).show();
            return;
        }
        if (uri == null) {
            model.request.close();
            model.request = null;
            return;
        }
        if (model.request.needsPassword()) {
            model.destination = uri;
            Toast.makeText(this, R.string.export_password_again, Toast.LENGTH_LONG).show();
            showPasswordDialog();
            return;
        }
        model.export(app(), uri);
    }

    private void showPlaintextRiskDialog(int messageRes, Runnable onConfirm) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.export_risk_title)
                .setMessage(messageRes)
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.export_risk_confirm, (d, w) -> onConfirm.run())
                .show();
    }

    private void onTotpCliDestinationChosen(@Nullable Uri uri) {
        destinationChosen(uri);
    }

    private void startGoogleExportFlow() {
        List<AccountExportOperations.GoogleIncompatibility> incompatibilities;
        try {
            incompatibilities = AccountExportOperations.checkGoogleCompatibility(catalog, selectedIds);
        } catch (RuntimeException e) {
            showError(e);
            return;
        }
        if (!incompatibilities.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            sb.append(getString(R.string.export_google_incompatible_intro)).append("\n\n");
            for (AccountExportOperations.GoogleIncompatibility item : incompatibilities) {
                String name = TransferUiHelpers.accountName(this, item.issuer, item.label);
                sb.append("• ").append(name).append("：")
                        .append(TransferUiHelpers.compatibilityReasons(this, item.reasons)).append("\n");
            }
            new MaterialAlertDialogBuilder(this)
                    .setTitle(R.string.export_google_incompatible_title)
                    .setMessage(sb.toString().trim())
                    .setPositiveButton(R.string.action_confirm, null)
                    .show();
            return;
        }

        TextInputEditText input = new TextInputEditText(this);
        input.setInputType(InputType.TYPE_CLASS_NUMBER);
        input.setSingleLine(true);
        input.setText("10");
        input.setHint(R.string.export_google_batch_hint);
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        FrameLayout container = new FrameLayout(this);
        container.setPadding(pad, pad / 2, pad, 0);
        container.addView(input);

        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.export_google_batch_title)
                .setView(container)
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.export_password_next, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String text = input.getText() == null ? "" : input.getText().toString().trim();
            int batchSize;
            try {
                batchSize = Integer.parseInt(text);
                if (batchSize <= 0) {
                    Toast.makeText(this, R.string.export_google_batch_invalid, Toast.LENGTH_SHORT).show();
                    return;
                }
            } catch (NumberFormatException e) {
                Toast.makeText(this, R.string.export_google_batch_invalid, Toast.LENGTH_SHORT).show();
                return;
            }
            setRequest(ExportRequest.Format.GOOGLE, batchSize, null);
            dialog.dismiss();
            createGoogleTextLauncher.launch(defaultFileName("codepop-google-migration", "txt"));
        }));
        dialog.show();
        focusAndShowKeyboard(dialog, input);
    }

    private void onGoogleTextDestinationChosen(@Nullable Uri uri) {
        destinationChosen(uri);
    }

    private void showError(RuntimeException error) {
        String message;
        if (error instanceof AccountExportOperations.ExportSecretException) {
            AccountExportOperations.ExportSecretException ex = (AccountExportOperations.ExportSecretException) error;
            String name = TransferUiHelpers.accountName(this, ex.issuer, ex.label);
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

    private static String defaultFileName(String prefix, String extension) {
        String date = new SimpleDateFormat("yyyyMMdd", Locale.US).format(new Date());
        return prefix + "-" + date + "." + extension;
    }

    @Override
    protected void onDestroy() {
        dismissProgress();
        model.detach();
        super.onDestroy();
    }
}
