package com.example.codepop.accounts;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** A flat, exclusive primary category. Its name can change without changing its ID. */
public final class AccountGroup {
    private final UUID id;
    private final String name;
    private final long sortOrder;
    private final Instant createdAt;
    private final Instant updatedAt;

    public AccountGroup(UUID id, String name, long sortOrder, Instant createdAt, Instant updatedAt) {
        this.id = Objects.requireNonNull(id, "id");
        this.name = SearchText.requireName(name);
        this.sortOrder = sortOrder;
        this.createdAt = ModelChecks.timestamp(createdAt);
        this.updatedAt = ModelChecks.timestamp(updatedAt);
    }

    public UUID getId() { return id; }
    public String getName() { return name; }
    public String getNameKey() { return SearchText.normalize(name); }
    public long getSortOrder() { return sortOrder; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }

    @Override
    public boolean equals(Object other) {
        if (this == other) { return true; }
        if (!(other instanceof AccountGroup)) { return false; }
        AccountGroup that = (AccountGroup) other;
        return sortOrder == that.sortOrder && id.equals(that.id) && name.equals(that.name)
                && createdAt.equals(that.createdAt) && updatedAt.equals(that.updatedAt);
    }

    @Override
    public int hashCode() {
        return Objects.hash(id, name, sortOrder, createdAt, updatedAt);
    }

    @Override
    public String toString() { return "AccountGroup{id=" + id + '}'; }
}
