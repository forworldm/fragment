package com.example.codepop.ui.transfer;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.example.codepop.R;
import com.example.codepop.application.transfer.ImportEntryDraft;
import com.example.codepop.databinding.ItemImportEntryBinding;
import com.google.android.material.color.MaterialColors;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Adapter showing decoded import drafts with explicit issue, conflict, and group indicators. */
final class ImportEntryAdapter extends RecyclerView.Adapter<ImportEntryAdapter.ViewHolder> {
    interface Listener {
        void onToggleSelected(int position, ImportEntryDraft entry, boolean selected);

        void onEditEntry(int position, ImportEntryDraft entry);
    }

    private final Listener listener;
    private List<ImportEntryDraft> entries = Collections.emptyList();
    private Map<UUID, String> groupNames = Collections.emptyMap();

    ImportEntryAdapter(Listener listener) {
        this.listener = listener;
    }

    void submit(List<ImportEntryDraft> entries, Map<UUID, String> groupNames) {
        this.entries = entries;
        this.groupNames = groupNames;
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public ViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemImportEntryBinding binding = ItemImportEntryBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new ViewHolder(binding);
    }

    @Override
    public void onBindViewHolder(@NonNull ViewHolder holder, int position) {
        holder.bind(entries.get(position), position, groupNames, listener);
    }

    @Override
    public int getItemCount() {
        return entries.size();
    }

    static final class ViewHolder extends RecyclerView.ViewHolder {
        private final ItemImportEntryBinding binding;

        ViewHolder(ItemImportEntryBinding binding) {
            super(binding.getRoot());
            this.binding = binding;
        }

        void bind(ImportEntryDraft entry, int position, Map<UUID, String> groupNames, Listener listener) {
            Context context = binding.getRoot().getContext();
            String title = entry.issuer.trim().isEmpty() ? entry.label.trim() : entry.issuer.trim();
            if (title.isEmpty()) {
                title = context.getString(R.string.transfer_unnamed);
            }
            binding.titleText.setText(title);

            String subtitle = entry.issuer.trim().isEmpty() ? "" : entry.label.trim();
            if (subtitle.isEmpty()) {
                binding.subtitleText.setVisibility(View.GONE);
            } else {
                binding.subtitleText.setVisibility(View.VISIBLE);
                binding.subtitleText.setText(subtitle);
            }

            ImportEntryDraft.Issue issue = entry.blockingIssue();
            binding.paramsText.setText(TransferUiHelpers.formatDraftParams(context, entry));
            int normalColor = MaterialColors.getColor(
                    binding.paramsText, com.google.android.material.R.attr.colorOnSurfaceVariant);
            int errorColor = MaterialColors.getColor(
                    binding.paramsText, androidx.appcompat.R.attr.colorError);
            binding.paramsText.setTextColor(issue == ImportEntryDraft.Issue.NONE ? normalColor : errorColor);

            if (issue != ImportEntryDraft.Issue.NONE) {
                binding.issueBadge.setVisibility(View.VISIBLE);
                binding.issueBadge.setText(TransferUiHelpers.issueLabel(context, issue));
            } else {
                binding.issueBadge.setVisibility(View.GONE);
            }

            if (entry.isIdConflict()) {
                binding.conflictBadge.setVisibility(View.VISIBLE);
                int badgeRes;
                switch (entry.conflictResolution) {
                    case OVERWRITE:
                        badgeRes = R.string.import_badge_id_conflict_overwrite;
                        break;
                    case CREATE_NEW:
                        badgeRes = R.string.import_badge_id_conflict_new;
                        break;
                    case SKIP:
                    default:
                        badgeRes = R.string.import_badge_id_conflict_skip;
                        break;
                }
                binding.conflictBadge.setText(badgeRes);
            } else if (entry.isPossibleDuplicate()) {
                binding.conflictBadge.setVisibility(View.VISIBLE);
                binding.conflictBadge.setText(R.string.import_badge_possible_dup);
            } else {
                binding.conflictBadge.setVisibility(View.GONE);
            }

            String groupName = entry.groupId == null ? null : groupNames.get(entry.groupId);
            if (groupName != null && !groupName.isEmpty()) {
                binding.groupBadge.setVisibility(View.VISIBLE);
                binding.groupBadge.setText(groupName);
            } else {
                binding.groupBadge.setVisibility(View.GONE);
            }

            if (entry.getSourceIssue() != ImportEntryDraft.Issue.NONE && !entry.getRawSummary().isEmpty()) {
                binding.rawSummaryText.setVisibility(View.VISIBLE);
                binding.rawSummaryText.setText(
                        context.getString(R.string.import_source_raw, entry.getRawSummary()));
            } else {
                binding.rawSummaryText.setVisibility(View.GONE);
            }

            binding.checkBox.setOnCheckedChangeListener(null);
            binding.checkBox.setChecked(entry.selected
                    && entry.conflictResolution != ImportEntryDraft.ConflictResolution.SKIP);
            binding.checkBox.setOnCheckedChangeListener((buttonView, isChecked) ->
                    listener.onToggleSelected(position, entry, isChecked));

            binding.getRoot().setOnClickListener(v -> listener.onEditEntry(position, entry));
        }
    }
}
