package com.example.codepop.application.transfer;

import com.example.codepop.accounts.AccountCatalog;
import com.example.codepop.accounts.SearchText;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Validates only classifications referenced by accounts selected for submission. */
public final class ImportCategoryValidator {
    private ImportCategoryValidator() {
    }

    public static boolean isValid(ImportSession session, AccountCatalog existing) {
        Set<UUID> groups = new HashSet<>();
        Set<UUID> tags = new HashSet<>();
        for (ImportEntryDraft entry : session.getEntries()) {
            if (!entry.selected || entry.conflictResolution == ImportEntryDraft.ConflictResolution.SKIP) {
                continue;
            }
            groups.add(entry.groupId);
            tags.addAll(entry.tagIds);
        }

        Set<String> groupNames = new HashSet<>();
        existing.getGroups().values().forEach(g -> groupNames.add(g.getNameKey()));
        Set<String> tagNames = new HashSet<>();
        existing.getTags().values().forEach(t -> tagNames.add(t.getNameKey()));
        return validate(session.getGroupMappings(), groups, existing.getGroups().keySet(), groupNames)
                && validate(session.getTagMappings(), tags, existing.getTags().keySet(), tagNames);
    }

    public static void requireValid(ImportSession session, AccountCatalog existing) {
        if (!isValid(session, existing)) {
            throw new IllegalStateException("Unresolved or conflicting category decision");
        }
    }

    public static boolean isNameAvailable(ImportSession session, AccountCatalog existing,
            CategoryMapping edited, String name) {
        String key = SearchText.normalize(name);
        if (key.isEmpty()) {
            return false;
        }
        boolean groups = edited.kind == CategoryMapping.Kind.GROUP;
        boolean exists = groups
                ? existing.getGroups().values().stream().anyMatch(g -> g.getNameKey().equals(key))
                : existing.getTags().values().stream().anyMatch(t -> t.getNameKey().equals(key));
        if (exists) {
            return false;
        }
        for (CategoryMapping mapping : groups ? session.getGroupMappings() : session.getTagMappings()) {
            if (mapping != edited && mapping.action != CategoryMapping.Action.REUSE_EXISTING
                    && SearchText.normalize(mapping.effectiveName()).equals(key)) {
                return false;
            }
        }
        return true;
    }

    private static boolean validate(List<CategoryMapping> mappings, Set<UUID> referenced,
            Set<UUID> existingIds, Set<String> names) {
        Set<UUID> resolved = new HashSet<>(existingIds);
        for (CategoryMapping mapping : mappings) {
            if (!referenced.contains(mapping.referenceId)) {
                continue;
            }
            if (!mapping.isValid()) {
                return false;
            }
            if (mapping.action == CategoryMapping.Action.REUSE_EXISTING) {
                if (!existingIds.contains(mapping.existingId)) {
                    return false;
                }
            } else if (!names.add(SearchText.normalize(mapping.effectiveName()))) {
                return false;
            }
            resolved.add(mapping.referenceId);
        }
        referenced.remove(null);
        return resolved.containsAll(referenced);
    }
}
