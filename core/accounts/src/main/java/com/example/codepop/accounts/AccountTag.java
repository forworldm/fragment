package com.example.codepop.accounts;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** A reusable label linked to any number of accounts. */
public final class AccountTag {
    private final UUID id;
    private final String name;
    private final Instant createdAt;
    private final Instant updatedAt;

    public AccountTag(UUID id, String name, Instant createdAt, Instant updatedAt) {
        this.id = Objects.requireNonNull(id, "id");
        this.name = SearchText.requireName(name);
        this.createdAt = ModelChecks.timestamp(createdAt);
        this.updatedAt = ModelChecks.timestamp(updatedAt);
    }

    public UUID getId() { return id; }
    public String getName() { return name; }
    public String getNameKey() { return SearchText.normalize(name); }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }

    @Override
    public boolean equals(Object other) {
        if (this == other) { return true; }
        if (!(other instanceof AccountTag)) { return false; }
        AccountTag that = (AccountTag) other;
        return id.equals(that.id) && name.equals(that.name)
                && createdAt.equals(that.createdAt) && updatedAt.equals(that.updatedAt);
    }

    @Override
    public int hashCode() { return Objects.hash(id, name, createdAt, updatedAt); }

    @Override
    public String toString() { return "AccountTag{id=" + id + '}'; }
}
