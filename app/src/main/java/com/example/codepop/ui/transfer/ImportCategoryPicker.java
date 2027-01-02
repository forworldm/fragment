package com.example.codepop.ui.transfer;

import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ListView;

import androidx.appcompat.app.AlertDialog;

import com.example.codepop.R;
import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.SearchText;
import com.example.codepop.application.transfer.CategoryMapping;
import com.example.codepop.application.transfer.ImportSession;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

/** Searchable review-only classification selection, including newly drafted categories. */
final class ImportCategoryPicker {
    private final ImportActivity activity;
    private final ImportSession session;
    private final AccountCatalog catalog;

    ImportCategoryPicker(ImportActivity activity, ImportSession session, AccountCatalog catalog) {
        this.activity = activity;
        this.session = session;
        this.catalog = catalog;
    }

    Map<UUID, String> names(boolean groups) {
        Map<UUID, String> names = new LinkedHashMap<>();
        if (groups) {
            catalog.getOrderedGroups().forEach(g -> names.put(g.getId(), g.getName()));
        } else {
            catalog.getOrderedTags().forEach(t -> names.put(t.getId(), t.getName()));
        }
        for (CategoryMapping mapping : mappings(groups)) {
            String name = mapping.action == CategoryMapping.Action.REUSE_EXISTING
                    ? mapping.existingName : mapping.effectiveName();
            names.put(mapping.referenceId, name);
        }
        return names;
    }

    void show(boolean groups, Set<UUID> selected, Consumer<Set<UUID>> accept) {
        Map<UUID, String> options = new LinkedHashMap<>();
        if (groups) {
            options.put(null, activity.getString(R.string.group_ungrouped));
            catalog.getOrderedGroups().forEach(g -> options.put(g.getId(), g.getName()));
        } else {
            catalog.getOrderedTags().forEach(t -> options.put(t.getId(), t.getName()));
        }
        Set<UUID> checked = new LinkedHashSet<>();
        for (UUID id : selected) {
            checked.add(resolveReusedId(groups, id));
        }
        for (CategoryMapping mapping : mappings(groups)) {
            if (mapping.action != CategoryMapping.Action.REUSE_EXISTING) {
                options.put(mapping.referenceId, mapping.effectiveName());
            }
        }
        Map<UUID, String> choices = options;
        LinearLayout content = new LinearLayout(activity);
        content.setOrientation(LinearLayout.VERTICAL);
        EditText search = new EditText(activity);
        search.setHint(R.string.search_hint);
        search.setSingleLine(true);
        ListView list = new ListView(activity);
        list.setChoiceMode(groups ? ListView.CHOICE_MODE_SINGLE : ListView.CHOICE_MODE_MULTIPLE);
        int height = (int) (280 * activity.getResources().getDisplayMetrics().density);
        content.addView(search);
        content.addView(list, new LinearLayout.LayoutParams(-1, height));

        List<UUID> visible = new ArrayList<>();
        Runnable refresh = () -> {
            visible.clear();
            List<String> labels = new ArrayList<>();
            String query = SearchText.normalize(search.getText().toString());
            choices.forEach((id, name) -> {
                if (SearchText.normalize(name).contains(query)) {
                    visible.add(id);
                    boolean fromDocument = mappings(groups).stream().anyMatch(m -> m.referenceId.equals(id));
                    labels.add(fromDocument ? activity.getString(R.string.import_category_from_document, name) : name);
                }
            });
            list.setAdapter(new ArrayAdapter<>(activity, groups
                    ? android.R.layout.simple_list_item_single_choice
                    : android.R.layout.simple_list_item_multiple_choice, labels));
            for (int i = 0; i < visible.size(); i++) {
                list.setItemChecked(i, checked.contains(visible.get(i)));
            }
        };
        list.setOnItemClickListener((parent, view, position, id) -> {
            UUID choice = visible.get(position);
            if (groups) {
                checked.clear();
            }
            if (list.isItemChecked(position)) {
                checked.add(choice);
            } else {
                checked.remove(choice);
            }
        });
        search.addTextChangedListener(new SimpleTextWatcher(refresh));
        refresh.run();
        new MaterialAlertDialogBuilder(activity)
                .setTitle(groups ? R.string.account_group_label : R.string.account_tags_label)
                .setView(content)
                .setNegativeButton(R.string.action_cancel, null)
                .setNeutralButton(R.string.category_new, (d, w) -> create(groups, checked, accept))
                .setPositiveButton(R.string.action_confirm, (d, w) -> accept.accept(checked))
                .show();
    }

    private void create(boolean groups, Set<UUID> checked, Consumer<Set<UUID>> accept) {
        EditText input = new EditText(activity);
        input.setSingleLine(true);
        int pad = (int) (20 * activity.getResources().getDisplayMetrics().density);
        FrameLayout container = new FrameLayout(activity);
        container.setPadding(pad, pad / 2, pad, 0);
        container.addView(input);
        AlertDialog dialog = new MaterialAlertDialogBuilder(activity)
                .setTitle(R.string.category_new)
                .setView(container)
                .setNegativeButton(R.string.action_cancel, (d, w) -> show(groups, checked, accept))
                .setPositiveButton(R.string.action_confirm, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String name = input.getText().toString().trim();
            String key = SearchText.normalize(name);
            if (key.isEmpty() || names(groups).values().stream()
                    .anyMatch(n -> SearchText.normalize(n).equals(key))) {
                input.setError(activity.getString(R.string.import_category_name_invalid));
                return;
            }
            Instant now = Instant.now();
            long sortOrder = groups ? (catalog.getGroups().size() + session.getGroupMappings().size()) * 1000L : 0L;
            CategoryMapping mapping = new CategoryMapping(groups ? CategoryMapping.Kind.GROUP
                    : CategoryMapping.Kind.TAG, UUID.randomUUID(), name,
                    sortOrder, now, now, CategoryMapping.Conflict.NONE, null, null);
            mappings(groups).add(mapping);
            if (groups) {
                checked.clear();
            }
            checked.add(mapping.referenceId);
            dialog.dismiss();
            show(groups, checked, accept);
        }));
        dialog.show();
        input.requestFocus();
        if (dialog.getWindow() != null) {
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        }
    }

    private UUID resolveReusedId(boolean groups, UUID id) {
        if (id == null) {
            return null;
        }
        for (CategoryMapping mapping : mappings(groups)) {
            if (mapping.referenceId.equals(id)
                    && mapping.action == CategoryMapping.Action.REUSE_EXISTING
                    && mapping.existingId != null) {
                return mapping.existingId;
            }
        }
        return id;
    }

    private List<CategoryMapping> mappings(boolean groups) {
        return groups ? session.getGroupMappings() : session.getTagMappings();
    }
}
