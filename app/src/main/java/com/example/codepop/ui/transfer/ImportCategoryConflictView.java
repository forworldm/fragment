package com.example.codepop.ui.transfer;

import android.view.LayoutInflater;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;

import androidx.appcompat.app.AlertDialog;

import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.application.transfer.CategoryMapping;
import com.example.codepop.application.transfer.ImportCategoryValidator;
import com.example.codepop.application.transfer.ImportSession;
import com.example.codepop.databinding.ItemImportCategoryMappingBinding;
import com.example.codepop.databinding.ItemImportHeaderBinding;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.textfield.TextInputEditText;

import java.util.ArrayList;
import java.util.List;

/** Renders explicit category conflict decisions without committing them. */
final class ImportCategoryConflictView {
    private final ImportActivity activity;
    private final ItemImportHeaderBinding header;
    private final ImportSession session;
    private final AccountCatalog existingCatalog;
    private final Runnable changed;

    ImportCategoryConflictView(ImportActivity activity,
            ItemImportHeaderBinding header,
            ImportSession session, AccountCatalog existingCatalog, Runnable changed) {
        this.activity = activity;
        this.header = header;
        this.session = session;
        this.existingCatalog = existingCatalog;
        this.changed = changed;
    }

    void render() {
        header.categoryConflictsContainer.removeAllViews();
        if (session == null) {
            header.categoryConflictsSection.setVisibility(View.GONE);
            return;
        }
        List<CategoryMapping> conflicts = new ArrayList<>();
        for (CategoryMapping m : session.getGroupMappings()) {
            if (m.conflict != CategoryMapping.Conflict.NONE) {
                conflicts.add(m);
            }
        }
        for (CategoryMapping m : session.getTagMappings()) {
            if (m.conflict != CategoryMapping.Conflict.NONE) {
                conflicts.add(m);
            }
        }
        if (conflicts.isEmpty()) {
            header.categoryConflictsSection.setVisibility(View.GONE);
            return;
        }
        header.categoryConflictsSection.setVisibility(View.VISIBLE);
        LayoutInflater inflater = LayoutInflater.from(activity);
        for (CategoryMapping mapping : conflicts) {
            ItemImportCategoryMappingBinding card = ItemImportCategoryMappingBinding.inflate(
                    inflater, header.categoryConflictsContainer, false);
            String kindLabel = activity.getString(mapping.kind == CategoryMapping.Kind.GROUP
                    ? R.string.import_category_group : R.string.import_category_tag);
            int descRes = mapping.conflict == CategoryMapping.Conflict.SAME_ID
                    ? R.string.import_category_conflict_same_id
                    : R.string.import_category_conflict_same_name;
            card.mappingDescText.setText(activity.getString(descRes, kindLabel, mapping.existingName));
            updateMappingDetail(card, mapping, kindLabel);

            card.chipReuse.setChecked(mapping.action == CategoryMapping.Action.REUSE_EXISTING);
            card.chipRename.setChecked(mapping.action == CategoryMapping.Action.RENAME);
            card.chipReuse.setOnClickListener(v -> {
                mapping.action = CategoryMapping.Action.REUSE_EXISTING;
                card.chipReuse.setChecked(true);
                updateMappingDetail(card, mapping, kindLabel);
                changed.run();
            });
            card.chipRename.setOnClickListener(v -> {
                card.chipRename.setChecked(mapping.action == CategoryMapping.Action.RENAME);
                card.chipReuse.setChecked(mapping.action == CategoryMapping.Action.REUSE_EXISTING);
                promptCategoryRename(card, mapping, kindLabel);
            });
            header.categoryConflictsContainer.addView(card.getRoot());
        }
    }

    private void updateMappingDetail(
            ItemImportCategoryMappingBinding card, CategoryMapping mapping, String kindLabel) {
        if (mapping.action == CategoryMapping.Action.RENAME) {
            card.mappingDetailText.setText(activity.getString(
                    R.string.import_category_renamed_to, kindLabel, mapping.effectiveName()));
        } else if (mapping.action == CategoryMapping.Action.REUSE_EXISTING) {
            card.mappingDetailText.setText(activity.getString(R.string.import_category_reused, mapping.existingName));
        } else {
            card.mappingDetailText.setText(R.string.import_category_undecided);
        }
    }

    private void promptCategoryRename(
            ItemImportCategoryMappingBinding card, CategoryMapping mapping, String kindLabel) {
        TextInputEditText input = new TextInputEditText(activity);
        input.setSingleLine(true);
        input.setText(mapping.customName);
        int pad = (int) (20 * activity.getResources().getDisplayMetrics().density);
        FrameLayout container = new FrameLayout(activity);
        container.setPadding(pad, pad / 2, pad, 0);
        container.addView(input);

        AlertDialog dialog = new MaterialAlertDialogBuilder(activity)
                .setTitle(R.string.import_category_rename_title)
                .setView(container)
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_confirm, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String next = input.getText() == null ? "" : input.getText().toString().trim();
            if (!ImportCategoryValidator.isNameAvailable(
                    session, existingCatalog, mapping, next)) {
                input.setError(activity.getString(R.string.import_category_name_invalid));
                return;
            }
            mapping.action = CategoryMapping.Action.RENAME;
            mapping.customName = next;
            card.chipRename.setChecked(true);
            updateMappingDetail(card, mapping, kindLabel);
            changed.run();
            dialog.dismiss();
        }));
        dialog.show();
        input.requestFocus();
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        }
    }

}
