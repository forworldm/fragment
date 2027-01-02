package com.example.codepop.ui.account;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.core.graphics.drawable.DrawableCompat;

import com.example.codepop.CodePopApp;
import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.account.AccountDraft;
import com.example.codepop.application.account.OtpAuthAccountDraft;
import com.example.codepop.application.transfer.QrScanSession;
import com.example.codepop.databinding.ActivityAccountEditBinding;
import com.example.codepop.databinding.DialogNameInputBinding;
import com.example.codepop.storage.StorageException;
import com.example.codepop.totp.Base32;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;
import com.example.codepop.transfer.TransferException;
import com.example.codepop.ui.common.OtpFormatter;
import com.example.codepop.ui.common.SecretInputHelper;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.UiErrorMessages;
import com.example.codepop.ui.qr.QrScanActivity;
import com.google.android.material.chip.Chip;
import com.google.android.material.color.MaterialColors;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.snackbar.Snackbar;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

public final class AccountEditActivity extends SecureActivity {
    private static final String EXTRA_ACCOUNT_ID = "account_id";
    private static final String EXTRA_OPEN_REPLACE_SECRET = "open_replace_secret";

    private static final String STATE_DRAFT_LOADED = "draft_loaded";
    private static final String STATE_GROUP_ID = "group_id";
    private static final String STATE_TAG_IDS = "tag_ids";
    private static final String STATE_PARAMS_EXPANDED = "params_expanded";
    private static final String STATE_OPEN_REPLACE_PENDING = "open_replace_pending";
    private static final String STATE_ALGO = "algo";
    private static final String STATE_DIGITS = "digits";

    private ActivityAccountEditBinding binding;
    private AccountCatalog catalog;
    private UUID editingId;
    private TotpAccount existing;
    private UUID selectedGroupId;
    private final Set<UUID> selectedTagIds = new LinkedHashSet<>();
    private boolean paramsExpanded;
    private boolean openReplaceSecretOnLoad;
    private boolean draftLoaded;
    private boolean rebuildingCategories;
    private boolean formEnabled;
    private boolean saving;

    private final ActivityResultLauncher<Intent> scanQrLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (result.getResultCode() != RESULT_OK || result.getData() == null) {
                    return;
                }
                ArrayList<String> texts = result.getData().getStringArrayListExtra(QrScanActivity.EXTRA_RESULTS);
                if (texts != null && !texts.isEmpty()) {
                    applyScannedOtpAuthUri(texts.get(0));
                }
            });

    public static Intent createAddIntent(Context context) {
        return new Intent(context, AccountEditActivity.class);
    }

    public static Intent createEditIntent(Context context, UUID accountId, boolean openReplaceSecret) {
        Intent intent = new Intent(context, AccountEditActivity.class);
        intent.putExtra(EXTRA_ACCOUNT_ID, accountId.toString());
        intent.putExtra(EXTRA_OPEN_REPLACE_SECRET, openReplaceSecret);
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityAccountEditBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);
        binding.toolbar.setNavigationOnClickListener(v -> finish());

        String idExtra = getIntent().getStringExtra(EXTRA_ACCOUNT_ID);
        if (idExtra != null) {
            editingId = UUID.fromString(idExtra);
        }

        boolean isEdit = editingId != null;
        int titleRes = isEdit ? R.string.account_title_edit : R.string.account_title_add;
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(titleRes);
        } else {
            binding.toolbar.setTitle(titleRes);
        }
        binding.addSecretSection.setVisibility(isEdit ? View.GONE : View.VISIBLE);
        binding.scanQrButton.setVisibility(isEdit ? View.GONE : View.VISIBLE);
        binding.scanQrButton.setOnClickListener(v ->
                scanQrLauncher.launch(QrScanActivity.createIntent(this,
                        QrScanSession.Format.OTPAUTH)));
        binding.replaceSecretButton.setVisibility(isEdit ? View.VISIBLE : View.GONE);

        setupSecretWatcher();
        setupParamsSection();

        if (savedInstanceState != null) {
            // Non-sensitive draft fields only; raw secret text is intentionally never persisted here.
            draftLoaded = savedInstanceState.getBoolean(STATE_DRAFT_LOADED, false);
            String groupExtra = savedInstanceState.getString(STATE_GROUP_ID);
            selectedGroupId = groupExtra != null ? UUID.fromString(groupExtra) : null;
            ArrayList<String> tagExtras = savedInstanceState.getStringArrayList(STATE_TAG_IDS);
            selectedTagIds.clear();
            if (tagExtras != null) {
                for (String raw : tagExtras) {
                    selectedTagIds.add(UUID.fromString(raw));
                }
            }
            paramsExpanded = savedInstanceState.getBoolean(STATE_PARAMS_EXPANDED, false);
            binding.paramsDetailSection.setVisibility(paramsExpanded ? View.VISIBLE : View.GONE);
            binding.paramsToggleText.setText(paramsExpanded
                    ? R.string.account_params_toggle_collapse
                    : R.string.account_params_toggle_expand);
            openReplaceSecretOnLoad = savedInstanceState.getBoolean(STATE_OPEN_REPLACE_PENDING, false);
            applyAlgorithmChip(savedInstanceState.getString(STATE_ALGO, OtpAlgorithm.SHA1.name()));
            applyDigitsChip(savedInstanceState.getInt(STATE_DIGITS, 6));
            updateParamsSummary();
        } else {
            openReplaceSecretOnLoad = getIntent().getBooleanExtra(EXTRA_OPEN_REPLACE_SECRET, false);
        }

        binding.replaceSecretButton.setOnClickListener(v -> openReplaceSecretDialog());

        setFormEnabled(false);
        applyBottomInsetPadding(binding.accountScrollView, true);
        loadCatalogAndBind();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_account_edit, menu);
        return true;
    }

    @Override
    public boolean onPrepareOptionsMenu(Menu menu) {
        boolean actionsEnabled = formEnabled && !saving;
        MenuItem saveItem = menu.findItem(R.id.action_save);
        if (saveItem != null) {
            saveItem.setEnabled(actionsEnabled);
            if (saveItem.getIcon() != null) {
                int tint = MaterialColors.getColor(binding.toolbar, androidx.appcompat.R.attr.colorPrimary);
                DrawableCompat.setTint(saveItem.getIcon().mutate(), tint);
                saveItem.getIcon().setAlpha(actionsEnabled ? 255 : 96);
            }
        }
        MenuItem deleteItem = menu.findItem(R.id.action_delete);
        if (deleteItem != null) {
            deleteItem.setVisible(editingId != null);
            deleteItem.setEnabled(actionsEnabled);
            if (deleteItem.getIcon() != null) {
                int tint = MaterialColors.getColor(binding.toolbar, androidx.appcompat.R.attr.colorError);
                DrawableCompat.setTint(deleteItem.getIcon().mutate(), tint);
                deleteItem.getIcon().setAlpha(actionsEnabled ? 255 : 96);
            }
        }
        return super.onPrepareOptionsMenu(menu);
    }

    @Override
    public boolean onOptionsItemSelected(@NonNull MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_save) {
            save();
            return true;
        }
        if (id == R.id.action_delete) {
            confirmDelete();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putBoolean(STATE_DRAFT_LOADED, draftLoaded);
        if (selectedGroupId != null) {
            outState.putString(STATE_GROUP_ID, selectedGroupId.toString());
        }
        ArrayList<String> tagExtras = new ArrayList<>(selectedTagIds.size());
        for (UUID id : selectedTagIds) {
            tagExtras.add(id.toString());
        }
        outState.putStringArrayList(STATE_TAG_IDS, tagExtras);
        outState.putBoolean(STATE_PARAMS_EXPANDED, paramsExpanded);
        outState.putBoolean(STATE_OPEN_REPLACE_PENDING, openReplaceSecretOnLoad);
        outState.putString(STATE_ALGO, selectedAlgorithm().name());
        outState.putInt(STATE_DIGITS, selectedDigits());
    }

    private void setFormEnabled(boolean enabled) {
        formEnabled = enabled;
        setChildrenEnabled(binding.getRoot(), enabled);
        binding.toolbar.setEnabled(true);
        invalidateOptionsMenu();
    }

    private void setSaving(boolean saving) {
        this.saving = saving;
        invalidateOptionsMenu();
    }

    private static void setChildrenEnabled(View view, boolean enabled) {
        if (view instanceof com.google.android.material.appbar.MaterialToolbar) {
            return;
        }
        view.setEnabled(enabled);
        if (view instanceof android.view.ViewGroup) {
            android.view.ViewGroup group = (android.view.ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                setChildrenEnabled(group.getChildAt(i), enabled);
            }
        }
    }

    private void setupSecretWatcher() {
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
            String raw = textOf(binding.secretInput);
            String cleaned = SecretInputHelper.stripSeparators(raw);
            binding.secretInput.setText(cleaned);
            binding.secretInput.setSelection(cleaned.length());
        });
    }

    private void setupParamsSection() {
        binding.algoSha1.setChecked(true);
        binding.digits6.setChecked(true);
        updateParamsSummary();

        binding.paramsHeader.setOnClickListener(v -> {
            paramsExpanded = !paramsExpanded;
            binding.paramsDetailSection.setVisibility(paramsExpanded ? View.VISIBLE : View.GONE);
            binding.paramsToggleText.setText(paramsExpanded
                    ? R.string.account_params_toggle_collapse
                    : R.string.account_params_toggle_expand);
        });

        binding.algorithmChipGroup.setOnCheckedStateChangeListener((g, ids) -> updateParamsSummary());
        binding.digitsChipGroup.setOnCheckedStateChangeListener((g, ids) -> updateParamsSummary());
        TextWatcher watcher = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                binding.periodLayout.setError(null);
                binding.t0Layout.setError(null);
                updateParamsSummary();
            }
            @Override public void afterTextChanged(Editable s) {}
        };
        binding.periodInput.addTextChangedListener(watcher);
        binding.t0Input.addTextChangedListener(watcher);
    }

    private void updateParamsSummary() {
        String algo = algorithmDisplayName(selectedAlgorithm());
        int digits = selectedDigits();
        long period = parseLongOrDefault(textOf(binding.periodInput), 30);
        long t0 = parseLongOrDefault(textOf(binding.t0Input), 0);
        if (t0 != 0L) {
            binding.paramsSummaryText.setText(getString(R.string.account_params_summary_with_t0, algo, digits, period, t0));
        } else {
            binding.paramsSummaryText.setText(getString(R.string.account_params_summary, algo, digits, period));
        }
    }

    private static String algorithmDisplayName(OtpAlgorithm algorithm) {
        switch (algorithm) {
            case SHA256:
                return "SHA-256";
            case SHA512:
                return "SHA-512";
            case SHA1:
            default:
                return "SHA-1";
        }
    }

    private void loadCatalogAndBind() {
        app().runStorage(store -> store.loadCatalog(), new CodePopApp.Callback<AccountCatalog>() {
            @Override
            public void onSuccess(AccountCatalog loaded) {
                catalog = loaded;
                if (editingId != null) {
                    existing = loaded.getAccounts().get(editingId);
                    if (existing == null) {
                        Snackbar.make(binding.getRoot(), R.string.account_not_found, Snackbar.LENGTH_LONG).show();
                        finish();
                        return;
                    }
                    if (!draftLoaded) {
                        bindExisting(existing);
                        draftLoaded = true;
                    }
                } else {
                    draftLoaded = true;
                }
                if (selectedGroupId != null && !loaded.getGroups().containsKey(selectedGroupId)) {
                    selectedGroupId = null;
                }
                selectedTagIds.retainAll(loaded.getTags().keySet());
                rebuildCategoryChips();
                setFormEnabled(true);
                if (openReplaceSecretOnLoad && existing != null) {
                    openReplaceSecretOnLoad = false;
                    openReplaceSecretDialog();
                }
            }

            @Override
            public void onError(RuntimeException error) {
                String msg = error instanceof StorageException
                        ? UiErrorMessages.forStorage(AccountEditActivity.this, (StorageException) error)
                        : getString(R.string.error_storage_generic);
                Snackbar.make(binding.getRoot(), msg, Snackbar.LENGTH_INDEFINITE)
                        .setAction(R.string.action_retry, view -> loadCatalogAndBind())
                        .show();
            }
        });
    }

    private void bindExisting(TotpAccount account) {
        binding.issuerInput.setText(account.getIssuer());
        binding.labelInput.setText(account.getLabel());
        binding.noteInput.setText(account.getNote());
        binding.pinnedSwitch.setChecked(account.isPinned());
        selectedGroupId = account.getGroupId();
        selectedTagIds.clear();
        selectedTagIds.addAll(account.getTagIds());

        TotpParameters params = account.getParameters();
        applyAlgorithmChip(params.getAlgorithm().name());
        applyDigitsChip(params.getDigits());
        binding.periodInput.setText(String.valueOf(params.getPeriodSeconds()));
        binding.t0Input.setText(String.valueOf(params.getInitialTime().getEpochSecond()));
        updateParamsSummary();
    }

    private void applyAlgorithmChip(String algorithmName) {
        if (OtpAlgorithm.SHA256.name().equals(algorithmName)) {
            binding.algoSha256.setChecked(true);
        } else if (OtpAlgorithm.SHA512.name().equals(algorithmName)) {
            binding.algoSha512.setChecked(true);
        } else {
            binding.algoSha1.setChecked(true);
        }
    }

    private void applyDigitsChip(int digits) {
        if (digits == 7) {
            binding.digits7.setChecked(true);
        } else if (digits == 8) {
            binding.digits8.setChecked(true);
        } else {
            binding.digits6.setChecked(true);
        }
    }

    private void rebuildCategoryChips() {
        if (catalog == null) {
            return;
        }
        rebuildingCategories = true;
        binding.groupChipGroup.removeAllViews();

        Chip noneChip = createGroupChip(getString(R.string.group_ungrouped), null);
        binding.groupChipGroup.addView(noneChip);
        for (AccountGroup group : catalog.getOrderedGroups()) {
            binding.groupChipGroup.addView(createGroupChip(group.getName(), group.getId()));
        }

        binding.tagsChipGroup.removeAllViews();
        for (AccountTag tag : catalog.getOrderedTags()) {
            Chip chip = (Chip) getLayoutInflater().inflate(R.layout.item_filter_chip, binding.tagsChipGroup, false);
            chip.setId(View.generateViewId());
            chip.setText(tag.getName());
            chip.setChecked(selectedTagIds.contains(tag.getId()));
            chip.setOnCheckedChangeListener((buttonView, isChecked) -> {
                if (rebuildingCategories) {
                    return;
                }
                if (isChecked) {
                    selectedTagIds.add(tag.getId());
                } else {
                    selectedTagIds.remove(tag.getId());
                }
            });
            binding.tagsChipGroup.addView(chip);
        }

        Chip newTagChip = new Chip(this);
        newTagChip.setText(R.string.account_tag_new);
        newTagChip.setOnClickListener(v -> showInlineCreateTagDialog());
        binding.tagsChipGroup.addView(newTagChip);
        rebuildingCategories = false;
    }

    private Chip createGroupChip(String text, @Nullable UUID groupId) {
        Chip chip = (Chip) getLayoutInflater().inflate(R.layout.item_filter_chip, binding.groupChipGroup, false);
        chip.setId(View.generateViewId());
        chip.setText(text);
        chip.setChecked(groupId == null ? selectedGroupId == null : groupId.equals(selectedGroupId));
        chip.setOnCheckedChangeListener((buttonView, isChecked) -> {
            if (!rebuildingCategories && isChecked) {
                selectedGroupId = groupId;
            }
        });
        return chip;
    }

    private void showInlineCreateTagDialog() {
        DialogNameInputBinding dialogBinding = DialogNameInputBinding.inflate(LayoutInflater.from(this));
        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.category_add_tag)
                .setView(dialogBinding.getRoot())
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_add, null)
                .create();

        dialog.setOnShowListener(ignored -> {
            focusAndShowKeyboard(dialog, dialogBinding.nameInput);
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String raw = dialogBinding.nameInput.getText() == null ? "" : dialogBinding.nameInput.getText().toString();
            if (raw.trim().isEmpty()) {
                dialogBinding.nameLayout.setError(getString(R.string.category_name_required));
                return;
            }
            Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
            AccountTag tag;
            try {
                tag = new AccountTag(UUID.randomUUID(), raw, now, now);
            } catch (IllegalArgumentException e) {
                dialogBinding.nameLayout.setError(getString(R.string.category_name_required));
                return;
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
            app().runStorage(store -> {
                store.write(writer -> writer.createTag(tag));
                return store.loadCatalog();
            }, new CodePopApp.Callback<AccountCatalog>() {
                @Override
                public void onSuccess(AccountCatalog loaded) {
                    catalog = loaded;
                    selectedTagIds.add(tag.getId());
                    rebuildCategoryChips();
                    dialog.dismiss();
                }

                @Override
                public void onError(RuntimeException error) {
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                    String msg = error instanceof StorageException
                            ? UiErrorMessages.forStorage(AccountEditActivity.this, (StorageException) error)
                            : getString(R.string.error_storage_generic);
                    dialogBinding.nameLayout.setError(msg);
                }
            });
            });
        });
        dialog.show();
    }

    private void save() {
        binding.issuerLayout.setError(null);
        binding.labelLayout.setError(null);
        binding.secretLayout.setError(null);
        binding.periodLayout.setError(null);
        binding.t0Layout.setError(null);

        String issuer = textOf(binding.issuerInput);
        String label = textOf(binding.labelInput);
        if (issuer.trim().isEmpty() && label.trim().isEmpty()) {
            binding.labelLayout.setError(getString(R.string.account_identity_required));
            return;
        }

        int period;
        try {
            period = Integer.parseInt(textOf(binding.periodInput).trim());
            if (period <= 0) {
                throw new NumberFormatException();
            }
        } catch (NumberFormatException e) {
            expandParamsIfNeeded();
            binding.periodLayout.setError(getString(R.string.account_period_invalid));
            return;
        }

        Instant initialTime;
        try {
            long t0 = Long.parseLong(textOf(binding.t0Input).trim());
            if (t0 < 0 || t0 > Instant.MAX.getEpochSecond()) {
                throw new NumberFormatException();
            }
            initialTime = Instant.ofEpochSecond(t0);
        } catch (NumberFormatException e) {
            expandParamsIfNeeded();
            binding.t0Layout.setError(getString(R.string.account_t0_invalid));
            return;
        }

        if (catalog == null) {
            return;
        }

        TotpParameters params = new TotpParameters(selectedAlgorithm(), selectedDigits(), period, initialTime);
        String note = textOf(binding.noteInput);
        boolean pinned = binding.pinnedSwitch.isChecked();
        Instant now = Instant.ofEpochMilli(System.currentTimeMillis());

        AccountDraft draft = new AccountDraft(issuer, label, note, selectedGroupId, selectedTagIds, params, pinned);

        if (editingId == null) {
            String rawSecret = textOf(binding.secretInput);
            if (rawSecret.isEmpty()) {
                binding.secretLayout.setError(getString(R.string.account_secret_required));
                return;
            }
            byte[] secret;
            try {
                secret = Base32.decode(rawSecret);
            } catch (IllegalArgumentException e) {
                binding.secretLayout.setError(getString(R.string.account_secret_invalid));
                return;
            }
            UUID newId = UUID.randomUUID();
            setSaving(true);
            app().runStorage(store -> {
                app().getAccountOperations().create(store, newId, draft, secret, now);
                return null;
            }, new CodePopApp.Callback<Void>() {
                @Override
                public void onSuccess(Void result) {
                    finish();
                }

                @Override
                public void onError(RuntimeException error) {
                    Arrays.fill(secret, (byte) 0);
                    setSaving(false);
                    showError(error);
                }
            });
        } else {
            if (existing == null) {
                return;
            }
            UUID id = editingId;
            setSaving(true);
            app().runStorage(store -> {
                app().getAccountOperations().edit(store, id, draft, now);
                return null;
            }, new CodePopApp.Callback<Void>() {
                @Override
                public void onSuccess(Void result) {
                    finish();
                }

                @Override
                public void onError(RuntimeException error) {
                    setSaving(false);
                    showError(error);
                }
            });
        }
    }

    private void openReplaceSecretDialog() {
        if (editingId == null) {
            return;
        }
        UUID id = editingId;
        ReplaceSecretDialog.show(this, (secret, onSuccess, onError) ->
                app().runStorage(store -> {
                    app().getAccountOperations().replaceSecret(store, id, secret);
                    return null;
                }, new CodePopApp.Callback<Void>() {
                    @Override
                    public void onSuccess(Void result) {
                        onSuccess.run();
                        Snackbar.make(binding.getRoot(), R.string.account_replace_secret_success,
                                Snackbar.LENGTH_SHORT).show();
                    }

                    @Override
                    public void onError(RuntimeException error) {
                        String msg = error instanceof StorageException
                                ? UiErrorMessages.forStorage(AccountEditActivity.this, (StorageException) error)
                                : getString(R.string.error_secret_key_unavailable);
                        onError.onError(msg);
                    }
                }));
    }

    private void confirmDelete() {
        if (existing == null) {
            return;
        }
        String display = OtpFormatter.primaryTitle(existing);
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.account_delete_title)
                .setMessage(getString(R.string.account_delete_message, display))
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_delete, (d, w) -> {
                    UUID id = existing.getId();
                    app().runStorage(store -> {
                        app().getAccountOperations().delete(store, id);
                        return null;
                    }, new CodePopApp.Callback<Void>() {
                        @Override
                        public void onSuccess(Void result) {
                            finish();
                        }

                        @Override
                        public void onError(RuntimeException error) {
                            showError(error);
                        }
                    });
                })
                .show();
    }

    private void expandParamsIfNeeded() {
        if (!paramsExpanded) {
            paramsExpanded = true;
            binding.paramsDetailSection.setVisibility(View.VISIBLE);
            binding.paramsToggleText.setText(R.string.account_params_toggle_collapse);
        }
    }

    private void applyScannedOtpAuthUri(String rawUri) {
        try (OtpAuthAccountDraft draft = OtpAuthAccountDraft.decode(rawUri)) {
            byte[] secret = draft.copySecret();
            try {
                binding.issuerInput.setText(draft.issuer);
                binding.labelInput.setText(draft.label);
                binding.secretInput.setText(Base32.encode(secret));
            } finally {
                Arrays.fill(secret, (byte) 0);
            }

            TotpParameters parameters = draft.parameters;
            binding.secretCleanBanner.setVisibility(View.GONE);
            applyAlgorithmChip(parameters.getAlgorithm().name());
            applyDigitsChip(parameters.getDigits());
            binding.periodInput.setText(String.valueOf(parameters.getPeriodSeconds()));
            binding.t0Input.setText("0");
            updateParamsSummary();

            if (!parameters.equals(TotpParameters.DEFAULT)) {
                expandParamsIfNeeded();
            }
            Snackbar.make(binding.getRoot(), draft.usedDefaults
                    ? R.string.qr_filled_with_defaults : R.string.qr_filled_check, Snackbar.LENGTH_LONG).show();
        } catch (OtpAuthAccountDraft.Unsupported e) {
            int resource;
            Object value = e.value;
            switch (e.problem) {
                case TYPE:
                    resource = "hotp".equalsIgnoreCase(e.value)
                            ? R.string.qr_error_hotp_unsupported
                            : R.string.qr_error_type_unsupported;
                    break;
                case EMPTY_SECRET:
                    resource = R.string.qr_error_empty_secret;
                    break;
                case ALGORITHM:
                    resource = R.string.qr_error_algo_unsupported;
                    break;
                case DIGITS:
                    resource = R.string.qr_error_digits_invalid;
                    value = Integer.parseInt(e.value);
                    break;
                default:
                    resource = R.string.qr_error_period_invalid;
                    value = Integer.parseInt(e.value);
                    break;
            }
            Snackbar.make(binding.getRoot(), getString(resource, value), Snackbar.LENGTH_LONG).show();
        } catch (TransferException e) {
            Snackbar.make(binding.getRoot(), R.string.qr_error_invalid_otpauth, Snackbar.LENGTH_LONG).show();
        }
    }

    private void showError(RuntimeException error) {
        String msg = error instanceof StorageException
                ? UiErrorMessages.forStorage(this, (StorageException) error)
                : getString(R.string.error_storage_generic);
        Snackbar.make(binding.getRoot(), msg, Snackbar.LENGTH_LONG).show();
    }

    private OtpAlgorithm selectedAlgorithm() {
        int id = binding.algorithmChipGroup.getCheckedChipId();
        if (id == R.id.algoSha256) {
            return OtpAlgorithm.SHA256;
        }
        if (id == R.id.algoSha512) {
            return OtpAlgorithm.SHA512;
        }
        return OtpAlgorithm.SHA1;
    }

    private int selectedDigits() {
        int id = binding.digitsChipGroup.getCheckedChipId();
        if (id == R.id.digits7) {
            return 7;
        }
        if (id == R.id.digits8) {
            return 8;
        }
        return 6;
    }

    private static String textOf(android.widget.TextView view) {
        CharSequence text = view.getText();
        return text == null ? "" : text.toString();
    }

    private static long parseLongOrDefault(String text, long fallback) {
        try {
            return Long.parseLong(text.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
