package com.example.codepop.ui.transfer;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.example.codepop.R;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.databinding.ItemExportAccountBinding;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Checklist adapter for selecting accounts to export. */
final class ExportAccountAdapter extends RecyclerView.Adapter<ExportAccountAdapter.ViewHolder> {
    interface Listener {
        void onToggleAccount(UUID accountId, boolean checked);
    }

    private final Listener listener;
    private List<TotpAccount> accounts = Collections.emptyList();
    private Set<UUID> selectedIds = Collections.emptySet();
    private Map<UUID, String> groupNames = Collections.emptyMap();

    ExportAccountAdapter(Listener listener) {
        this.listener = listener;
    }

    void submit(List<TotpAccount> accounts, Set<UUID> selectedIds, Map<UUID, String> groupNames) {
        this.accounts = accounts;
        this.selectedIds = selectedIds;
        this.groupNames = groupNames;
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public ViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemExportAccountBinding binding = ItemExportAccountBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new ViewHolder(binding);
    }

    @Override
    public void onBindViewHolder(@NonNull ViewHolder holder, int position) {
        TotpAccount account = accounts.get(position);
        holder.bind(account, selectedIds.contains(account.getId()), groupNames, listener);
    }

    @Override
    public int getItemCount() {
        return accounts.size();
    }

    static final class ViewHolder extends RecyclerView.ViewHolder {
        private final ItemExportAccountBinding binding;

        ViewHolder(ItemExportAccountBinding binding) {
            super(binding.getRoot());
            this.binding = binding;
        }

        void bind(TotpAccount account, boolean checked, Map<UUID, String> groupNames, Listener listener) {
            Context context = binding.getRoot().getContext();
            String issuer = account.getIssuer().trim();
            String label = account.getLabel().trim();
            if (!issuer.isEmpty()) {
                binding.titleText.setText(issuer);
                if (!label.isEmpty()) {
                    binding.subtitleText.setVisibility(View.VISIBLE);
                    binding.subtitleText.setText(label);
                } else {
                    binding.subtitleText.setVisibility(View.GONE);
                }
            } else {
                binding.titleText.setText(label.isEmpty() ? context.getString(R.string.transfer_unnamed) : label);
                binding.subtitleText.setVisibility(View.GONE);
            }

            binding.paramsText.setText(TransferUiHelpers.formatParams(context, account.getParameters()));
            String groupName = account.getGroupId() == null ? null : groupNames.get(account.getGroupId());
            if (groupName != null && !groupName.isEmpty()) {
                binding.groupBadge.setVisibility(View.VISIBLE);
                binding.groupBadge.setText(groupName);
            } else {
                binding.groupBadge.setVisibility(View.GONE);
            }

            binding.checkBox.setOnCheckedChangeListener(null);
            binding.checkBox.setChecked(checked);
            binding.checkBox.setOnCheckedChangeListener((buttonView, isChecked) ->
                    listener.onToggleAccount(account.getId(), isChecked));
            binding.getRoot().setOnClickListener(v -> binding.checkBox.toggle());
        }
    }
}
