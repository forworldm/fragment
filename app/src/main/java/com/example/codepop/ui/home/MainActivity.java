package com.example.codepop.ui.home;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.HapticFeedbackConstants;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.recyclerview.widget.ItemTouchHelper;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.example.codepop.CodePopApp;
import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.accounts.GroupFilter;
import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.application.order.ReorderPlanner;
import com.example.codepop.application.otp.OtpCodeCache;
import com.example.codepop.databinding.ActivityMainBinding;
import com.example.codepop.storage.StorageException;
import com.example.codepop.ui.account.AccountEditActivity;
import com.example.codepop.ui.category.CategoryManageActivity;
import com.example.codepop.ui.common.QueryPruner;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.UiErrorMessages;
import com.example.codepop.ui.settings.SettingsActivity;
import com.google.android.material.chip.Chip;
import com.google.android.material.snackbar.Snackbar;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

public final class MainActivity extends SecureActivity {
    private static final long TICK_INTERVAL_MS = 250L;
    private static final String STATE_KEYWORD = "keyword";
    private static final String STATE_GROUP_KIND = "group_kind";
    private static final String STATE_GROUP_ID = "group_id";
    private static final String STATE_TAG_IDS = "tag_ids";
    private static final String STATE_TAG_MATCH = "tag_match";
    private static final String STATE_PINNED_ONLY = "pinned_only";
    private static final String STATE_SORT = "sort";

    private ActivityMainBinding binding;
    private AccountListAdapter adapter;
    private ItemTouchHelper touchHelper;
    private final Handler tickerHandler = new Handler(Looper.getMainLooper());
    private final Runnable tickRunnable = new Runnable() {
        @Override
        public void run() {
            if (!resumed) {
                return;
            }
            refreshVisibleRows();
            tickerHandler.postDelayed(this, TICK_INTERVAL_MS);
        }
    };

    private AccountCatalog catalog;
    private String keyword = "";
    private GroupFilter groupFilter = GroupFilter.all();
    private Set<UUID> selectedTagIds = new LinkedHashSet<>();
    private AccountQuery.TagMatch tagMatch = AccountQuery.TagMatch.ALL;
    private boolean pinnedOnly;
    private AccountQuery.Sort sort = AccountQuery.Sort.MANUAL;
    private boolean reorderMode;
    private boolean resumed;
    private boolean rebuildingChips;
    private boolean loadFailed;

    private final List<TotpAccount> reorderBuffer = new ArrayList<>();
    private final List<TotpAccount> cachedVisibleAccounts = new ArrayList<>();
    private AccountRowPresenter rowPresenter;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);

        rowPresenter = new AccountRowPresenter(
                this, app().getOtpCodeCache(), app().getOtpCodeLoader(), this::refreshVisibleRows);

        sort = app().getSettings().getDefaultSort();
        if (savedInstanceState != null) {
            restoreQueryState(savedInstanceState);
        }
        setupRecycler();
        setupSearchAndFilters();
        if (!keyword.isEmpty()) {
            binding.searchInput.setText(keyword);
        }
        binding.addFab.setOnClickListener(v -> startActivity(AccountEditActivity.createAddIntent(this)));
        binding.reorderDoneButton.setOnClickListener(v -> commitReorder());
        applyBottomInsetPadding(binding.accountRecyclerView, false);
        applyBottomInsetMargin(binding.addFab);
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_KEYWORD, keyword);
        outState.putString(STATE_GROUP_KIND, groupFilter.getKind().name());
        if (groupFilter.getGroupId() != null) {
            outState.putString(STATE_GROUP_ID, groupFilter.getGroupId().toString());
        }
        ArrayList<String> tagIdStrings = new ArrayList<>(selectedTagIds.size());
        for (UUID id : selectedTagIds) {
            tagIdStrings.add(id.toString());
        }
        outState.putStringArrayList(STATE_TAG_IDS, tagIdStrings);
        outState.putString(STATE_TAG_MATCH, tagMatch.name());
        outState.putBoolean(STATE_PINNED_ONLY, pinnedOnly);
        outState.putString(STATE_SORT, sort.name());
    }

    private void restoreQueryState(Bundle state) {
        keyword = state.getString(STATE_KEYWORD, "");
        String kindName = state.getString(STATE_GROUP_KIND, GroupFilter.Kind.ALL.name());
        if (GroupFilter.Kind.UNGROUPED.name().equals(kindName)) {
            groupFilter = GroupFilter.ungrouped();
        } else if (GroupFilter.Kind.GROUP.name().equals(kindName)) {
            String rawGroupId = state.getString(STATE_GROUP_ID);
            groupFilter = rawGroupId != null ? GroupFilter.inGroup(UUID.fromString(rawGroupId)) : GroupFilter.all();
        } else {
            groupFilter = GroupFilter.all();
        }
        ArrayList<String> rawTags = state.getStringArrayList(STATE_TAG_IDS);
        selectedTagIds.clear();
        if (rawTags != null) {
            for (String raw : rawTags) {
                selectedTagIds.add(UUID.fromString(raw));
            }
        }
        String matchName = state.getString(STATE_TAG_MATCH, AccountQuery.TagMatch.ALL.name());
        tagMatch = AccountQuery.TagMatch.ANY.name().equals(matchName)
                ? AccountQuery.TagMatch.ANY : AccountQuery.TagMatch.ALL;
        pinnedOnly = state.getBoolean(STATE_PINNED_ONLY, false);
        String sortName = state.getString(STATE_SORT, sort.name());
        try {
            sort = AccountQuery.Sort.valueOf(sortName);
        } catch (IllegalArgumentException ignored) {
            sort = app().getSettings().getDefaultSort();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        app().getOtpCodeCache().retryTransientFailures();
        loadCatalog();
        tickerHandler.removeCallbacks(tickRunnable);
        tickerHandler.postDelayed(tickRunnable, TICK_INTERVAL_MS);
    }

    @Override
    protected void onPause() {
        resumed = false;
        tickerHandler.removeCallbacks(tickRunnable);
        super.onPause();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_home, menu);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(@NonNull MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_categories) {
            startActivity(new Intent(this, CategoryManageActivity.class));
            return true;
        }
        if (id == R.id.action_reorder) {
            toggleReorderMode();
            return true;
        }
        if (id == R.id.action_settings) {
            startActivity(new Intent(this, SettingsActivity.class));
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private void setupRecycler() {
        adapter = new AccountListAdapter(new AccountListAdapter.Listener() {
            @Override
            public AccountRowUiState currentRow(AccountRowUiState row) {
                return rowPresenter.buildRow(row.account, Instant.ofEpochMilli(System.currentTimeMillis()),
                        app().getSettings().isCompactMode(), true);
            }

            @Override
            public void onCopy(AccountRowUiState row) {
                if (row.rawCode == null) {
                    return;
                }
                int clearSeconds = app().getSettings().getClipboardClearSeconds();
                app().getClipboardHelper().copyCode(row.title, row.rawCode, clearSeconds);
                binding.getRoot().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                String message = clearSeconds > 0
                        ? getString(R.string.home_copied_with_clear, row.title, clearSeconds)
                        : getString(R.string.home_copied, row.title);
                Snackbar.make(binding.getRoot(), message, Snackbar.LENGTH_SHORT).show();
            }

            @Override
            public void onEdit(AccountRowUiState row) {
                startActivity(AccountEditActivity.createEditIntent(MainActivity.this, row.getId(), false));
            }

            @Override
            public void onCodeError(AccountRowUiState row) {
                OtpCodeCache.Failure failure = app().getOtpCodeCache().getFailure(row.getId());
                if (failure != null && failure.canRetry()) {
                    app().getOtpCodeCache().invalidate(row.getId());
                    refreshVisibleRows();
                    return;
                }
                onEdit(row);
            }

            @Override
            public void onFixSecret(AccountRowUiState row) {
                startActivity(AccountEditActivity.createEditIntent(MainActivity.this, row.getId(), true));
            }

            @Override
            public void onStartDrag(RecyclerView.ViewHolder holder) {
                if (reorderMode) {
                    touchHelper.startDrag(holder);
                }
            }
        });
        binding.accountRecyclerView.setLayoutManager(new LinearLayoutManager(this));
        binding.accountRecyclerView.setAdapter(adapter);
        binding.accountRecyclerView.setItemAnimator(null);
        binding.accountRecyclerView.addOnChildAttachStateChangeListener(
                new RecyclerView.OnChildAttachStateChangeListener() {
                    @Override
                    public void onChildViewAttachedToWindow(@NonNull View view) {
                        binding.accountRecyclerView.post(() -> refreshVisibleRows());
                    }

                    @Override
                    public void onChildViewDetachedFromWindow(@NonNull View view) {}
                });

        touchHelper = new ItemTouchHelper(new ItemTouchHelper.SimpleCallback(
                ItemTouchHelper.UP | ItemTouchHelper.DOWN, 0) {
            @Override
            public boolean isLongPressDragEnabled() {
                return false;
            }

            @Override
            public boolean onMove(@NonNull RecyclerView recyclerView,
                                  @NonNull RecyclerView.ViewHolder viewHolder,
                                  @NonNull RecyclerView.ViewHolder target) {
                if (!reorderMode) {
                    return false;
                }
                int from = viewHolder.getBindingAdapterPosition();
                int to = target.getBindingAdapterPosition();
                if (from == RecyclerView.NO_POSITION || to == RecyclerView.NO_POSITION) {
                    return false;
                }
                if (reorderBuffer.get(from).isPinned() != reorderBuffer.get(to).isPinned()) {
                    return false;
                }
                if (!ReorderPlanner.moveItem(reorderBuffer, from, to)) {
                    return false;
                }
                renderList();
                return true;
            }

            @Override
            public void onSwiped(@NonNull RecyclerView.ViewHolder viewHolder, int direction) {
                // Swipe actions are intentionally disabled.
            }
        });
        touchHelper.attachToRecyclerView(binding.accountRecyclerView);
    }

    private void setupSearchAndFilters() {
        binding.searchInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (reorderMode) {
                    return;
                }
                keyword = s == null ? "" : s.toString();
                refreshQueryView();
            }

            @Override
            public void afterTextChanged(Editable s) {
            }
        });

        binding.filterChip.setOnClickListener(v -> {
            if (catalog == null || reorderMode) {
                return;
            }
            FilterSheetDialog.show(this, catalog, sort, pinnedOnly, selectedTagIds, tagMatch,
                    new FilterSheetDialog.OnApplyListener() {
                        @Override
                        public void onApply(AccountQuery.Sort newSort, boolean newPinnedOnly,
                                            Set<UUID> newTagIds, AccountQuery.TagMatch newMatch) {
                            sort = newSort;
                            pinnedOnly = newPinnedOnly;
                            selectedTagIds = new LinkedHashSet<>(newTagIds);
                            tagMatch = newMatch;
                            refreshQueryView();
                        }

                        @Override
                        public void onReset() {
                            resetFilters();
                        }
                    });
        });

        binding.clearFilterButton.setOnClickListener(v -> resetFilters());
    }

    private void loadCatalog() {
        app().runStorage(store -> store.loadCatalog(), new CodePopApp.Callback<AccountCatalog>() {
            @Override
            public void onSuccess(AccountCatalog loaded) {
                loadFailed = false;
                catalog = loaded;
                app().getOtpCodeCache().syncWithCatalog(loaded);
                groupFilter = QueryPruner.pruneGroup(groupFilter, loaded);
                selectedTagIds = QueryPruner.pruneTags(selectedTagIds, loaded);
                rebuildGroupChips();
                refreshQueryView();
            }

            @Override
            public void onError(RuntimeException error) {
                loadFailed = true;
                String msg = error instanceof StorageException
                        ? UiErrorMessages.forStorage(MainActivity.this, (StorageException) error)
                        : getString(R.string.error_storage_generic);
                showEmpty(getString(R.string.home_storage_error_title), msg, getString(R.string.action_retry),
                        v -> loadCatalog());
            }
        });
    }

    private void rebuildGroupChips() {
        if (catalog == null) {
            return;
        }
        rebuildingChips = true;
        binding.groupChipGroup.removeAllViews();

        Chip allChip = createGroupChip(
                getString(R.string.count_format, getString(R.string.group_all), catalog.countAccounts(GroupFilter.all())),
                GroupFilter.all()
        );
        binding.groupChipGroup.addView(allChip);

        int ungroupedCount = catalog.countAccounts(GroupFilter.ungrouped());
        if (ungroupedCount > 0 || groupFilter.getKind() == GroupFilter.Kind.UNGROUPED) {
            binding.groupChipGroup.addView(createGroupChip(
                    getString(R.string.count_format, getString(R.string.group_ungrouped), ungroupedCount),
                    GroupFilter.ungrouped()
            ));
        }

        for (AccountGroup group : catalog.getOrderedGroups()) {
            binding.groupChipGroup.addView(createGroupChip(
                    getString(R.string.count_format, group.getName(),
                            catalog.countAccounts(GroupFilter.inGroup(group.getId()))),
                    GroupFilter.inGroup(group.getId())
            ));
        }
        rebuildingChips = false;
    }

    private Chip createGroupChip(String text, GroupFilter target) {
        Chip chip = (Chip) getLayoutInflater().inflate(R.layout.item_filter_chip, binding.groupChipGroup, false);
        chip.setId(View.generateViewId());
        chip.setText(text);
        chip.setChecked(groupFilter.equals(target));
        chip.setOnCheckedChangeListener((buttonView, isChecked) -> {
            if (rebuildingChips || !isChecked || reorderMode) {
                return;
            }
            groupFilter = target;
            refreshQueryView();
        });
        return chip;
    }

    private void refreshQueryView() {
        cachedVisibleAccounts.clear();
        if (catalog != null) {
            AccountQuery query = QueryPruner.buildQuery(keyword, groupFilter, selectedTagIds,
                    tagMatch, pinnedOnly, sort, catalog);
            cachedVisibleAccounts.addAll(catalog.search(query));
            boolean showTags = app().getSettings().isShowTags();
            rowPresenter.updateMetadata(catalog, cachedVisibleAccounts, showTags);
        }
        renderFilterSummary();
        renderList();
    }

    private void renderFilterSummary() {
        List<String> parts = new ArrayList<>();
        boolean hasExtra = !selectedTagIds.isEmpty() || pinnedOnly || !keyword.trim().isEmpty()
                || groupFilter.getKind() != GroupFilter.Kind.ALL;
        if (hasExtra && catalog != null) {
            parts.add(getString(R.string.home_filter_result_count, cachedVisibleAccounts.size()));
        }
        if (!selectedTagIds.isEmpty()) {
            String mode = getString(tagMatch == AccountQuery.TagMatch.ANY
                    ? R.string.home_filter_match_any : R.string.home_filter_match_all);
            parts.add(getString(R.string.home_filter_summary_tags, selectedTagIds.size(), mode));
        }
        if (pinnedOnly) {
            parts.add(getString(R.string.home_filter_pinned));
        }
        parts.add(sortLabel(sort));
        binding.activeSummaryText.setText(String.join(" · ", parts));
        binding.clearFilterButton.setVisibility(hasExtra && !reorderMode ? View.VISIBLE : View.GONE);
    }

    private String sortLabel(AccountQuery.Sort target) {
        switch (target) {
            case ISSUER:
                return getString(R.string.sort_issuer);
            case LABEL:
                return getString(R.string.sort_label);
            case NEWEST:
                return getString(R.string.sort_newest);
            case MANUAL:
            default:
                return getString(R.string.sort_manual);
        }
    }

    private void resetFilters() {
        keyword = "";
        binding.searchInput.setText("");
        groupFilter = GroupFilter.all();
        selectedTagIds.clear();
        tagMatch = AccountQuery.TagMatch.ALL;
        pinnedOnly = false;
        if (catalog != null) {
            rebuildGroupChips();
        }
        refreshQueryView();
    }

    private void toggleReorderMode() {
        if (catalog == null) {
            return;
        }
        if (reorderMode) {
            commitReorder();
            return;
        }
        if (sort != AccountQuery.Sort.MANUAL) {
            Snackbar.make(binding.getRoot(), R.string.home_reorder_unavailable, Snackbar.LENGTH_SHORT).show();
            return;
        }
        if (cachedVisibleAccounts.size() < 2) {
            return;
        }
        reorderMode = true;
        rowPresenter.setReorderMode(true);
        reorderBuffer.clear();
        reorderBuffer.addAll(cachedVisibleAccounts);
        binding.reorderBanner.setVisibility(View.VISIBLE);
        binding.addFab.setVisibility(View.GONE);
        binding.searchLayout.setEnabled(false);
        binding.filterChip.setEnabled(false);
        binding.clearFilterButton.setVisibility(View.GONE);
        setGroupChipsEnabled(false);
        renderList();
    }

    private void setGroupChipsEnabled(boolean enabled) {
        for (int i = 0; i < binding.groupChipGroup.getChildCount(); i++) {
            binding.groupChipGroup.getChildAt(i).setEnabled(enabled);
        }
    }

    private void commitReorder() {
        if (!reorderMode || catalog == null) {
            return;
        }
        List<UUID> requestedIds = new ArrayList<>(reorderBuffer.size());
        for (TotpAccount account : reorderBuffer) {
            requestedIds.add(account.getId());
        }
        Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
        exitReorderMode();
        app().runStorage(store -> app().getAccountOperations().reorder(store, requestedIds, now),
                new CodePopApp.Callback<AccountCatalog>() {
                    @Override
                    public void onSuccess(AccountCatalog loaded) {
                        catalog = loaded;
                        rebuildGroupChips();
                        refreshQueryView();
                        Snackbar.make(binding.getRoot(), R.string.home_reorder_saved, Snackbar.LENGTH_SHORT).show();
                    }

                    @Override
                    public void onError(RuntimeException error) {
                        String msg = error instanceof StorageException
                                ? UiErrorMessages.forStorage(MainActivity.this, (StorageException) error)
                                : getString(R.string.error_storage_generic);
                        Snackbar.make(binding.getRoot(), msg, Snackbar.LENGTH_LONG).show();
                        loadCatalog();
                    }
                });
    }

    private void exitReorderMode() {
        reorderMode = false;
        rowPresenter.setReorderMode(false);
        reorderBuffer.clear();
        binding.reorderBanner.setVisibility(View.GONE);
        binding.addFab.setVisibility(View.VISIBLE);
        binding.searchLayout.setEnabled(true);
        binding.filterChip.setEnabled(true);
        setGroupChipsEnabled(true);
        renderFilterSummary();
    }

    private void renderList() {
        if (catalog == null || loadFailed) {
            return;
        }
        List<TotpAccount> accounts = reorderMode ? reorderBuffer : cachedVisibleAccounts;
        if (accounts.isEmpty()) {
            adapter.submitList(Collections.emptyList());
            if (catalog.getAccounts().isEmpty()) {
                showEmpty(getString(R.string.home_empty_title), getString(R.string.home_empty_desc),
                        getString(R.string.home_add_account),
                        v -> startActivity(AccountEditActivity.createAddIntent(this)));
            } else {
                showEmpty(getString(R.string.home_no_match_title), getString(R.string.home_no_match_desc),
                        getString(R.string.home_clear_filters), v -> resetFilters());
            }
            return;
        }

        binding.emptyState.setVisibility(View.GONE);
        binding.accountRecyclerView.setVisibility(View.VISIBLE);

        boolean compact = app().getSettings().isCompactMode();
        Instant now = Instant.ofEpochMilli(System.currentTimeMillis());

        List<AccountRowUiState> rows = new ArrayList<>(accounts.size());
        for (TotpAccount account : accounts) {
            rows.add(rowPresenter.buildRow(account, now, compact, false));
        }
        adapter.submitList(rows, this::refreshVisibleRows);
    }

    private void refreshVisibleRows() {
        if (!resumed || catalog == null || loadFailed) {
            return;
        }

        for (int i = 0; i < binding.accountRecyclerView.getChildCount(); i++) {
            View child = binding.accountRecyclerView.getChildAt(i);
            RecyclerView.ViewHolder holder = binding.accountRecyclerView.getChildViewHolder(child);
            int position = holder.getBindingAdapterPosition();
            if (position == RecyclerView.NO_POSITION || position >= adapter.getCurrentList().size()) {
                continue;
            }
            adapter.refresh((AccountListAdapter.ViewHolder) holder, adapter.getCurrentList().get(position));
        }
    }

    private void showEmpty(String title, String desc, @Nullable String actionLabel,
                           @Nullable View.OnClickListener action) {
        binding.accountRecyclerView.setVisibility(View.GONE);
        binding.emptyState.setVisibility(View.VISIBLE);
        binding.emptyTitle.setText(title);
        binding.emptyDesc.setText(desc);
        if (actionLabel != null && action != null) {
            binding.emptyActionButton.setVisibility(View.VISIBLE);
            binding.emptyActionButton.setText(actionLabel);
            binding.emptyActionButton.setOnClickListener(action);
        } else {
            binding.emptyActionButton.setVisibility(View.GONE);
        }
    }
}
