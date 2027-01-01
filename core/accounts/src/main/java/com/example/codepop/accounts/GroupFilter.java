package com.example.codepop.accounts;

import java.util.Objects;
import java.util.UUID;

/** Distinguishes all accounts, ungrouped accounts, and one explicit group. */
public final class GroupFilter {
    public enum Kind { ALL, UNGROUPED, GROUP }

    private static final GroupFilter ALL = new GroupFilter(Kind.ALL, null);
    private static final GroupFilter UNGROUPED = new GroupFilter(Kind.UNGROUPED, null);
    private final Kind kind;
    private final UUID groupId;

    private GroupFilter(Kind kind, UUID groupId) {
        this.kind = kind;
        this.groupId = groupId;
    }

    public static GroupFilter all() { return ALL; }
    public static GroupFilter ungrouped() { return UNGROUPED; }
    public static GroupFilter inGroup(UUID groupId) {
        return new GroupFilter(Kind.GROUP, Objects.requireNonNull(groupId, "groupId"));
    }

    public Kind getKind() { return kind; }
    /** Non-null only for GROUP. */
    public UUID getGroupId() { return groupId; }

    @Override
    public boolean equals(Object other) {
        if (this == other) { return true; }
        if (!(other instanceof GroupFilter)) { return false; }
        GroupFilter that = (GroupFilter) other;
        return kind == that.kind && Objects.equals(groupId, that.groupId);
    }

    @Override
    public int hashCode() { return Objects.hash(kind, groupId); }
}
