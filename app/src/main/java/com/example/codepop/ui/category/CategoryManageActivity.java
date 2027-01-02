package com.example.codepop.ui.category;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.recyclerview.widget.ItemTouchHelper;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.example.codepop.CodePopApp;
import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.accounts.AccountTag;
import com.example.codepop.accounts.GroupFilter;
import com.example.codepop.databinding.ActivityCategoryManageBinding;
import com.example.codepop.databinding.DialogNameInputBinding;
import com.example.codepop.storage.StorageException;
import com.example.codepop.application.category.CategoryOperations;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.UiErrorMessages;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.snackbar.Snackbar;
import com.google.android.material.tabs.TabLayout;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public final class CategoryManageActivity extends SecureActivity {
    private ActivityCategoryManageBinding binding;
    private CategoryAdapter adapter;
    private ItemTouchHelper touchHelper;
    private AccountCatalog catalog;
    private boolean showingGroups = true;
    private boolean dragged;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityCategoryManageBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        binding.toolbar.setNavigationOnClickListener(v -> finish());

        adapter = new CategoryAdapter(new CategoryAdapter.Listener() {
            @Override
            public void onEdit(CategoryAdapter.Item item) {
                if (showingGroups) {
                    showGroupDialog(catalog.getGroups().get(item.id));
                } else {
                    showTagDialog(catalog.getTags().get(item.id));
                }
            }

            @Override
            public void onDelete(CategoryAdapter.Item item) {
                if (showingGroups) {
                    confirmDeleteGroup(item);
                } else {
                    confirmDeleteTag(item);
                }
            }

            @Override
            public void onStartDrag(RecyclerView.ViewHolder holder) {
                if (showingGroups) {
                    dragged = false;
                    touchHelper.startDrag(holder);
                }
            }
        });

        binding.categoryRecyclerView.setLayoutManager(new LinearLayoutManager(this));
        binding.categoryRecyclerView.setAdapter(adapter);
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
                if (!showingGroups) {
                    return false;
                }
                int from = viewHolder.getBindingAdapterPosition();
                int to = target.getBindingAdapterPosition();
                if (from == RecyclerView.NO_POSITION || to == RecyclerView.NO_POSITION) {
                    return false;
                }
                adapter.move(from, to);
                dragged = true;
                return true;
            }

            @Override
            public void onSwiped(@NonNull RecyclerView.ViewHolder viewHolder, int direction) {
            }

            @Override
            public void clearView(@NonNull RecyclerView recyclerView, @NonNull RecyclerView.ViewHolder viewHolder) {
                super.clearView(recyclerView, viewHolder);
                if (showingGroups && dragged) {
                    dragged = false;
                    persistGroupOrder();
                }
            }
        });
        touchHelper.attachToRecyclerView(binding.categoryRecyclerView);

        binding.tabLayout.addOnTabSelectedListener(new TabLayout.OnTabSelectedListener() {
            @Override
            public void onTabSelected(TabLayout.Tab tab) {
                showingGroups = tab.getPosition() == 0;
                render();
            }

            @Override public void onTabUnselected(TabLayout.Tab tab) {}
            @Override public void onTabReselected(TabLayout.Tab tab) {}
        });

        binding.addFab.setOnClickListener(v -> {
            if (showingGroups) {
                showGroupDialog(null);
            } else {
                showTagDialog(null);
            }
        });
        applyBottomInsetPadding(binding.categoryRecyclerView, false);
        applyBottomInsetMargin(binding.addFab);

        loadCatalog();
    }

    private void loadCatalog() {
        app().runStorage(store -> store.loadCatalog(), new CodePopApp.Callback<AccountCatalog>() {
            @Override
            public void onSuccess(AccountCatalog loaded) {
                catalog = loaded;
                render();
            }

            @Override
            public void onError(RuntimeException error) {
                showError(error);
            }
        });
    }

    private void render() {
        binding.hintText.setText(showingGroups
                ? R.string.category_group_order_hint
                : R.string.category_tag_order_hint);
        binding.addFab.setText(showingGroups
                ? R.string.category_add_group
                : R.string.category_add_tag);

        if (catalog == null) {
            return;
        }
        List<CategoryAdapter.Item> items = new ArrayList<>();
        if (showingGroups) {
            for (AccountGroup group : catalog.getOrderedGroups()) {
                items.add(new CategoryAdapter.Item(
                        group.getId(),
                        group.getName(),
                        catalog.countAccounts(GroupFilter.inGroup(group.getId())),
                        true
                ));
            }
        } else {
            for (AccountTag tag : catalog.getOrderedTags()) {
                items.add(new CategoryAdapter.Item(
                        tag.getId(),
                        tag.getName(),
                        catalog.countAccountsWithTag(tag.getId()),
                        false
                ));
            }
        }
        adapter.submit(items);
        if (items.isEmpty()) {
            binding.emptyText.setVisibility(View.VISIBLE);
            binding.emptyText.setText(showingGroups
                    ? R.string.category_empty_groups
                    : R.string.category_empty_tags);
        } else {
            binding.emptyText.setVisibility(View.GONE);
        }
    }

    private void persistGroupOrder() {
        List<UUID> requestedIds = adapter.currentIds();
        Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
        app().runStorage(store -> CategoryOperations.reorderGroups(store, requestedIds, now),
                new CodePopApp.Callback<AccountCatalog>() {
                    @Override
                    public void onSuccess(AccountCatalog loaded) {
                        catalog = loaded;
                        render();
                    }

                    @Override
                    public void onError(RuntimeException error) {
                        showError(error);
                        loadCatalog();
                    }
                });
    }

    private void showGroupDialog(@Nullable AccountGroup existing) {
        DialogNameInputBinding dialogBinding = DialogNameInputBinding.inflate(LayoutInflater.from(this));
        if (existing != null) {
            dialogBinding.nameInput.setText(existing.getName());
            dialogBinding.nameInput.setSelection(existing.getName().length());
        }
        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(existing == null ? R.string.category_add_group : R.string.category_edit_group)
                .setView(dialogBinding.getRoot())
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_save, null)
                .create();

        dialog.setOnShowListener(ignored -> {
            focusAndShowKeyboard(dialog, dialogBinding.nameInput);
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                String raw = dialogBinding.nameInput.getText() == null ? "" : dialogBinding.nameInput.getText().toString();
                Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
                try {
                    new AccountGroup(UUID.randomUUID(), raw, 0L, now, now);
                } catch (IllegalArgumentException error) {
                    dialogBinding.nameLayout.setError(getString(R.string.category_name_required));
                    return;
                }

                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                UUID id = existing == null ? null : existing.getId();
                app().runStorage(store -> CategoryOperations.saveGroup(store, id, raw, now),
                        new CodePopApp.Callback<AccountCatalog>() {
                            @Override
                            public void onSuccess(AccountCatalog loaded) {
                                catalog = loaded;
                                render();
                                dialog.dismiss();
                                Snackbar.make(binding.getRoot(), R.string.category_saved, Snackbar.LENGTH_SHORT).show();
                            }

                            @Override
                            public void onError(RuntimeException error) {
                                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                                dialogBinding.nameLayout.setError(errorMessage(error));
                            }
                        });
            });
        });
        dialog.show();
    }

    private void showTagDialog(@Nullable AccountTag existing) {
        DialogNameInputBinding dialogBinding = DialogNameInputBinding.inflate(LayoutInflater.from(this));
        if (existing != null) {
            dialogBinding.nameInput.setText(existing.getName());
            dialogBinding.nameInput.setSelection(existing.getName().length());
        }
        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(existing == null ? R.string.category_add_tag : R.string.category_edit_tag)
                .setView(dialogBinding.getRoot())
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_save, null)
                .create();

        dialog.setOnShowListener(ignored -> {
            focusAndShowKeyboard(dialog, dialogBinding.nameInput);
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                String raw = dialogBinding.nameInput.getText() == null ? "" : dialogBinding.nameInput.getText().toString();
                Instant now = Instant.ofEpochMilli(System.currentTimeMillis());
                try {
                    new AccountTag(UUID.randomUUID(), raw, now, now);
                } catch (IllegalArgumentException e) {
                    dialogBinding.nameLayout.setError(getString(R.string.category_name_required));
                    return;
                }
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                UUID id = existing == null ? null : existing.getId();
                app().runStorage(store -> CategoryOperations.saveTag(store, id, raw, now),
                        new CodePopApp.Callback<AccountCatalog>() {
                            @Override
                            public void onSuccess(AccountCatalog loaded) {
                                catalog = loaded;
                                render();
                                dialog.dismiss();
                                Snackbar.make(binding.getRoot(), R.string.category_saved, Snackbar.LENGTH_SHORT).show();
                            }

                            @Override
                            public void onError(RuntimeException error) {
                                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                                dialogBinding.nameLayout.setError(errorMessage(error));
                            }
                        });
            });
        });
        dialog.show();
    }

    private void confirmDeleteGroup(CategoryAdapter.Item item) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.category_delete_group_title)
                .setMessage(getString(R.string.category_delete_group_message, item.name, item.accountCount))
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_delete, (d, w) ->
                        app().runStorage(store -> CategoryOperations.delete(store, item.id, true),
                                new CodePopApp.Callback<AccountCatalog>() {
                                    @Override
                                    public void onSuccess(AccountCatalog loaded) {
                                        catalog = loaded;
                                        render();
                                        Snackbar.make(binding.getRoot(), R.string.category_deleted,
                                                Snackbar.LENGTH_SHORT).show();
                                    }

                                    @Override
                                    public void onError(RuntimeException error) {
                                        showError(error);
                                    }
                                }))
                .show();
    }

    private void confirmDeleteTag(CategoryAdapter.Item item) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.category_delete_tag_title)
                .setMessage(getString(R.string.category_delete_tag_message, item.name, item.accountCount))
                .setNegativeButton(R.string.action_cancel, null)
                .setPositiveButton(R.string.action_delete, (d, w) ->
                        app().runStorage(store -> CategoryOperations.delete(store, item.id, false),
                                new CodePopApp.Callback<AccountCatalog>() {
                                    @Override
                                    public void onSuccess(AccountCatalog loaded) {
                                        catalog = loaded;
                                        render();
                                        Snackbar.make(binding.getRoot(), R.string.category_deleted,
                                                Snackbar.LENGTH_SHORT).show();
                                    }

                                    @Override
                                    public void onError(RuntimeException error) {
                                        showError(error);
                                    }
                                }))
                .show();
    }

    private String errorMessage(RuntimeException error) {
        return error instanceof StorageException ? UiErrorMessages.forStorage(this, (StorageException) error)
                                                 : getString(R.string.error_storage_generic);
    }

    private void showError(RuntimeException error) {
        Snackbar.make(binding.getRoot(), errorMessage(error), Snackbar.LENGTH_LONG).show();
    }
}
