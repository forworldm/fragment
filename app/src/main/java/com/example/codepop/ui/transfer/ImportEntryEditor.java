package com.example.codepop.ui.transfer;

import android.text.TextUtils;
import android.view.View;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;

import com.example.codepop.R;
import com.example.codepop.application.transfer.ImportEntryDraft;
import com.example.codepop.databinding.DialogImportEntryEditBinding;
import com.example.codepop.totp.OtpAlgorithm;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Edits one review draft without committing or changing its selection. */
final class ImportEntryEditor {
    private final ImportActivity activity;
    private final ImportCategoryPicker picker;
    private final Runnable changed;

    ImportEntryEditor(ImportActivity activity, ImportCategoryPicker picker, Runnable changed) {
        this.activity = activity;
        this.picker = picker;
        this.changed = changed;
    }

    void show(ImportEntryDraft entry) {
        DialogImportEntryEditBinding form = DialogImportEntryEditBinding.inflate(activity.getLayoutInflater());
        if (entry.hasUnfixableSourceIssue()) {
            form.sourceIssueCard.setVisibility(View.VISIBLE);
            form.sourceIssueText.setText(R.string.import_source_unfixable);
            form.sourceRawText.setText(activity.getString(R.string.import_source_raw, entry.getRawSummary()));
        }

        form.issuerInput.setText(entry.issuer);
        form.labelInput.setText(entry.label);
        form.noteInput.setText(entry.note);

        if (entry.canSplitLabelOnColon()) {
            form.splitColonButton.setVisibility(View.VISIBLE);
            form.splitColonButton.setOnClickListener(v -> {
                String label = form.labelInput.getText() == null ? "" : form.labelInput.getText().toString();
                int idx = label.indexOf(':');
                if (idx > 0 && idx < label.length() - 1) {
                    form.issuerInput.setText(label.substring(0, idx).trim());
                    form.labelInput.setText(label.substring(idx + 1).trim());
                    form.splitColonButton.setVisibility(View.GONE);
                }
            });
        }

        if (entry.algorithm == OtpAlgorithm.SHA1) {
            form.algoSha1.setChecked(true);
        } else if (entry.algorithm == OtpAlgorithm.SHA256) {
            form.algoSha256.setChecked(true);
        } else if (entry.algorithm == OtpAlgorithm.SHA512) {
            form.algoSha512.setChecked(true);
        }

        if (entry.digits != null) {
            if (entry.digits == 6) {
                form.digits6.setChecked(true);
            } else if (entry.digits == 7) {
                form.digits7.setChecked(true);
            } else if (entry.digits == 8) {
                form.digits8.setChecked(true);
            }
        }

        if (entry.periodSeconds != null) {
            form.periodInput.setText(String.valueOf(entry.periodSeconds));
        }
        if (entry.initialTimeSeconds != null) {
            form.t0Input.setText(String.valueOf(entry.initialTimeSeconds));
        }

        if (entry.isIdConflict()) {
            form.conflictSection.setVisibility(View.VISIBLE);
            if (entry.conflictResolution == ImportEntryDraft.ConflictResolution.OVERWRITE) {
                form.conflictOverwrite.setChecked(true);
            } else if (entry.conflictResolution == ImportEntryDraft.ConflictResolution.CREATE_NEW) {
                form.conflictNew.setChecked(true);
            } else {
                form.conflictSkip.setChecked(true);
            }
        }

        final UUID[] pickedGroup = {entry.groupId};
        final Set<UUID> pickedTags = new LinkedHashSet<>(entry.tagIds);
        Map<UUID, String> groupNames = picker.names(true);
        Map<UUID, String> tagNames = picker.names(false);
        updateGroupButtonText(form, pickedGroup[0], groupNames);
        updateTagsButtonText(form, pickedTags, tagNames);

        form.groupButton.setOnClickListener(v -> picker.show(true,
                new LinkedHashSet<>(Collections.singleton(pickedGroup[0])), chosen -> {
                    pickedGroup[0] = chosen.isEmpty() ? null : chosen.iterator().next();
                    updateGroupButtonText(form, pickedGroup[0], picker.names(true));
                }));
        form.tagsButton.setOnClickListener(v -> picker.show(false, pickedTags, chosen -> {
            pickedTags.clear();
            pickedTags.addAll(chosen);
            updateTagsButtonText(form, pickedTags, picker.names(false));
        }));

        AlertDialog dialog = new MaterialAlertDialogBuilder(activity)
                .setTitle(R.string.import_edit_title)
                .setView(form.getRoot())
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_save, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!saveEntryEdits(entry, form, pickedGroup[0], pickedTags)) {
                return;
            }
            dialog.dismiss();
            changed.run();
        }));
        dialog.show();
    }

    private boolean saveEntryEdits(
            ImportEntryDraft entry,
            DialogImportEntryEditBinding form,
            UUID pickedGroup,
            Set<UUID> pickedTags
    ) {
        String issuer = form.issuerInput.getText() == null ? "" : form.issuerInput.getText().toString().trim();
        String label = form.labelInput.getText() == null ? "" : form.labelInput.getText().toString().trim();
        String note = form.noteInput.getText() == null ? "" : form.noteInput.getText().toString();

        OtpAlgorithm algo = null;
        if (form.algoSha1.isChecked()) {
            algo = OtpAlgorithm.SHA1;
        } else if (form.algoSha256.isChecked()) {
            algo = OtpAlgorithm.SHA256;
        } else if (form.algoSha512.isChecked()) {
            algo = OtpAlgorithm.SHA512;
        }

        Integer digits = null;
        if (form.digits6.isChecked()) {
            digits = 6;
        } else if (form.digits7.isChecked()) {
            digits = 7;
        } else if (form.digits8.isChecked()) {
            digits = 8;
        }

        Integer period = null;
        String periodText = form.periodInput.getText() == null ? "" : form.periodInput.getText().toString().trim();
        if (!periodText.isEmpty()) {
            try {
                int parsed = Integer.parseInt(periodText);
                if (parsed <= 0) {
                    Toast.makeText(activity, R.string.account_period_invalid, Toast.LENGTH_SHORT).show();
                    return false;
                }
                period = parsed;
            } catch (NumberFormatException e) {
                Toast.makeText(activity, R.string.account_period_invalid, Toast.LENGTH_SHORT).show();
                return false;
            }
        }

        Long t0 = null;
        String t0Text = form.t0Input.getText() == null ? "" : form.t0Input.getText().toString().trim();
        if (!t0Text.isEmpty()) {
            try {
                long parsed = Long.parseLong(t0Text);
                if (parsed < 0 || parsed > Instant.MAX.getEpochSecond()) {
                    Toast.makeText(activity, R.string.account_t0_invalid, Toast.LENGTH_SHORT).show();
                    return false;
                }
                t0 = parsed;
            } catch (NumberFormatException e) {
                Toast.makeText(activity, R.string.account_t0_invalid, Toast.LENGTH_SHORT).show();
                return false;
            }
        }

        entry.issuer = issuer;
        entry.label = label;
        entry.note = note;
        entry.algorithm = algo;
        entry.digits = digits;
        entry.periodSeconds = period;
        entry.initialTimeSeconds = t0;
        entry.groupId = pickedGroup;
        entry.tagIds = new LinkedHashSet<>(pickedTags);

        if (entry.isIdConflict()) {
            if (form.conflictOverwrite.isChecked()) {
                entry.conflictResolution = ImportEntryDraft.ConflictResolution.OVERWRITE;
                entry.selected = entry.blockingIssue() == ImportEntryDraft.Issue.NONE;
            } else if (form.conflictNew.isChecked()) {
                entry.conflictResolution = ImportEntryDraft.ConflictResolution.CREATE_NEW;
                entry.selected = entry.blockingIssue() == ImportEntryDraft.Issue.NONE;
            } else {
                entry.conflictResolution = ImportEntryDraft.ConflictResolution.SKIP;
                entry.selected = false;
            }
        }
        return true;
    }

    private void updateGroupButtonText(
            DialogImportEntryEditBinding form, UUID groupId, Map<UUID, String> groupNames) {
        String name = groupId == null ? null : groupNames.get(groupId);
        form.groupButton.setText(name == null || name.isEmpty()
                ? activity.getString(R.string.group_ungrouped) : name);
    }

    private void updateTagsButtonText(
            DialogImportEntryEditBinding form, Set<UUID> tagIds, Map<UUID, String> tagNames) {
        if (tagIds.isEmpty()) {
            form.tagsButton.setText(R.string.import_edit_choose_tags);
            return;
        }
        List<String> labels = new ArrayList<>();
        for (UUID id : tagIds) {
            String name = tagNames.get(id);
            if (name != null && !name.isEmpty()) {
                labels.add(name);
            }
        }
        form.tagsButton.setText(labels.isEmpty()
                ? activity.getString(R.string.import_edit_choose_tags)
                : TextUtils.join("、", labels));
    }

}
