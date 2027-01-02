package com.example.codepop.ui.home;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;

import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.databinding.SheetFilterBinding;
import com.google.android.material.bottomsheet.BottomSheetDialog;
import com.google.android.material.chip.Chip;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

public final class FilterSheetDialog {
    public interface OnApplyListener {
        void onApply(AccountQuery.Sort sort, boolean pinnedOnly, Set<UUID> tagIds, AccountQuery.TagMatch match);
        void onReset();
    }

    public interface OnTagFilterListener {
        void onApply(Set<UUID> tagIds, AccountQuery.TagMatch match);
        void onReset();
    }

    private FilterSheetDialog() {
    }

    public static void showTagFilter(
            Context context,
            AccountCatalog catalog,
            Set<UUID> currentTags,
            AccountQuery.TagMatch currentMatch,
            OnTagFilterListener listener
    ) {
        showInternal(context, catalog, false, AccountQuery.Sort.MANUAL, false,
                currentTags, currentMatch, new OnApplyListener() {
                    @Override
                    public void onApply(AccountQuery.Sort sort, boolean pinnedOnly,
                                        Set<UUID> tagIds, AccountQuery.TagMatch match) {
                        listener.onApply(tagIds, match);
                    }

                    @Override
                    public void onReset() {
                        listener.onReset();
                    }
                });
    }

    public static void show(
            Context context,
            AccountCatalog catalog,
            AccountQuery.Sort currentSort,
            boolean currentPinnedOnly,
            Set<UUID> currentTags,
            AccountQuery.TagMatch currentMatch,
            OnApplyListener listener
    ) {
        showInternal(context, catalog, true, currentSort, currentPinnedOnly,
                currentTags, currentMatch, listener);
    }

    private static void showInternal(
            Context context,
            AccountCatalog catalog,
            boolean showSortAndPinned,
            AccountQuery.Sort currentSort,
            boolean currentPinnedOnly,
            Set<UUID> currentTags,
            AccountQuery.TagMatch currentMatch,
            OnApplyListener listener
    ) {
        BottomSheetDialog dialog = new BottomSheetDialog(context);
        SheetFilterBinding binding = SheetFilterBinding.inflate(LayoutInflater.from(context));
        dialog.setContentView(binding.getRoot());

        if (showSortAndPinned) {
            binding.sheetTitle.setText(R.string.filter_title);
            binding.sortAndPinnedSection.setVisibility(View.VISIBLE);
        } else {
            binding.sheetTitle.setText(R.string.filter_tags_section);
            binding.sortAndPinnedSection.setVisibility(View.GONE);
        }

        switch (currentSort) {
            case ISSUER:
                binding.sortIssuer.setChecked(true);
                break;
            case LABEL:
                binding.sortLabel.setChecked(true);
                break;
            case NEWEST:
                binding.sortNewest.setChecked(true);
                break;
            case MANUAL:
            default:
                binding.sortManual.setChecked(true);
                break;
        }

        binding.pinnedOnlySwitch.setChecked(currentPinnedOnly);
        if (currentMatch == AccountQuery.TagMatch.ANY) {
            binding.matchAnyChip.setChecked(true);
        } else {
            binding.matchAllChip.setChecked(true);
        }

        Set<UUID> selected = new LinkedHashSet<>(currentTags);
        binding.tagMatchGroup.setVisibility(selected.size() >= 2 ? View.VISIBLE : View.GONE);
        List<AccountTag> tags = catalog.getOrderedTags();
        if (tags.isEmpty()) {
            binding.tagsEmptyText.setVisibility(View.VISIBLE);
        } else {
            binding.tagsEmptyText.setVisibility(View.GONE);
            LayoutInflater inflater = LayoutInflater.from(context);
            for (AccountTag tag : tags) {
                Chip chip = (Chip) inflater.inflate(R.layout.item_filter_chip, binding.tagsChipGroup, false);
                chip.setText(context.getString(R.string.count_format,
                        tag.getName(), catalog.countAccountsWithTag(tag.getId())));
                chip.setChecked(selected.contains(tag.getId()));
                chip.setOnCheckedChangeListener((buttonView, isChecked) -> {
                    if (isChecked) {
                        selected.add(tag.getId());
                    } else {
                        selected.remove(tag.getId());
                    }
                    binding.tagMatchGroup.setVisibility(selected.size() >= 2 ? View.VISIBLE : View.GONE);
                });
                binding.tagsChipGroup.addView(chip);
            }
        }

        binding.resetButton.setOnClickListener(v -> {
            listener.onReset();
            dialog.dismiss();
        });

        binding.applyButton.setOnClickListener(v -> {
            AccountQuery.Sort sort = AccountQuery.Sort.MANUAL;
            int checkedSort = binding.sortChipGroup.getCheckedChipId();
            if (checkedSort == R.id.sortIssuer) {
                sort = AccountQuery.Sort.ISSUER;
            } else if (checkedSort == R.id.sortLabel) {
                sort = AccountQuery.Sort.LABEL;
            } else if (checkedSort == R.id.sortNewest) {
                sort = AccountQuery.Sort.NEWEST;
            }
            AccountQuery.TagMatch match = binding.matchAnyChip.isChecked()
                    ? AccountQuery.TagMatch.ANY
                    : AccountQuery.TagMatch.ALL;
            listener.onApply(sort, binding.pinnedOnlySwitch.isChecked(), selected, match);
            dialog.dismiss();
        });

        dialog.show();
    }
}
