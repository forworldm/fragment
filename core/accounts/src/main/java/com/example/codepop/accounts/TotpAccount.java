package com.example.codepop.accounts;

import com.example.codepop.totp.TotpParameters;

import java.time.Instant;
import java.util.Collection;
import java.util.Collections;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Immutable, searchable account metadata. Contains neither raw nor encrypted keys. */
public final class TotpAccount {
    private final UUID id;
    private final String issuer;
    private final String label;
    private final String note;
    private final UUID groupId;
    private final Set<UUID> tagIds;
    private final TotpParameters parameters;
    private final boolean pinned;
    private final long sortOrder;
    private final Instant createdAt;
    private final Instant updatedAt;

    private TotpAccount(Builder builder) {
        id = Objects.requireNonNull(builder.id, "id");
        issuer = SearchText.strip(builder.issuer);
        label = SearchText.strip(builder.label);
        if (SearchText.normalize(issuer).isEmpty() && SearchText.normalize(label).isEmpty()) {
            throw new IllegalArgumentException("issuer and label must not both be blank");
        }
        note = Objects.requireNonNull(builder.note, "note");
        groupId = builder.groupId;
        tagIds = ModelChecks.ids(builder.tagIds);
        parameters = Objects.requireNonNull(builder.parameters, "parameters");
        pinned = builder.pinned;
        sortOrder = builder.sortOrder;
        createdAt = ModelChecks.timestamp(builder.createdAt);
        updatedAt = ModelChecks.timestamp(builder.updatedAt);
    }

    public static Builder builder(UUID id, String label, Instant createdAt) {
        return new Builder(id, label, createdAt);
    }

    public Builder toBuilder() {
        return new Builder(id, label, createdAt).issuer(issuer).note(note).groupId(groupId)
                .tagIds(tagIds).parameters(parameters).pinned(pinned).sortOrder(sortOrder).updatedAt(updatedAt);
    }

    public UUID getId() { return id; }
    public String getIssuer() { return issuer; }
    public String getLabel() { return label; }
    public String getNote() { return note; }
    /** Null means ungrouped, not all groups. */
    public UUID getGroupId() { return groupId; }
    /** Membership only; use AccountCatalog.getAccountTags(UUID) for display order. */
    public Set<UUID> getTagIds() { return tagIds; }
    public TotpParameters getParameters() { return parameters; }
    public boolean isPinned() { return pinned; }
    /** Global manual order; group-filtered views preserve this relative order. */
    public long getSortOrder() { return sortOrder; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }

    @Override
    public boolean equals(Object other) {
        if (this == other) { return true; }
        if (!(other instanceof TotpAccount)) { return false; }
        TotpAccount that = (TotpAccount) other;
        return pinned == that.pinned && sortOrder == that.sortOrder && id.equals(that.id)
                && issuer.equals(that.issuer) && label.equals(that.label) && note.equals(that.note)
                && Objects.equals(groupId, that.groupId) && tagIds.equals(that.tagIds)
                && parameters.equals(that.parameters) && createdAt.equals(that.createdAt)
                && updatedAt.equals(that.updatedAt);
    }

    @Override
    public int hashCode() {
        return Objects.hash(id, issuer, label, note, groupId, tagIds, parameters,
                pinned, sortOrder, createdAt, updatedAt);
    }

    @Override
    public String toString() { return "TotpAccount{id=" + id + '}'; }

    public static final class Builder {
        private final UUID id;
        private String issuer = "";
        private String label;
        private String note = "";
        private UUID groupId;
        private Set<UUID> tagIds = Collections.emptySet();
        private TotpParameters parameters = TotpParameters.DEFAULT;
        private boolean pinned;
        private long sortOrder;
        private final Instant createdAt;
        private Instant updatedAt;

        private Builder(UUID id, String label, Instant createdAt) {
            this.id = id;
            this.label = label;
            this.createdAt = createdAt;
            this.updatedAt = createdAt;
        }

        public Builder issuer(String issuer) { this.issuer = issuer; return this; }
        public Builder label(String label) { this.label = label; return this; }
        public Builder note(String note) { this.note = note; return this; }
        public Builder groupId(UUID groupId) { this.groupId = groupId; return this; }
        public Builder tagIds(Collection<UUID> tagIds) { this.tagIds = ModelChecks.ids(tagIds); return this; }
        public Builder parameters(TotpParameters parameters) { this.parameters = parameters; return this; }
        public Builder pinned(boolean pinned) { this.pinned = pinned; return this; }
        public Builder sortOrder(long sortOrder) { this.sortOrder = sortOrder; return this; }
        public Builder updatedAt(Instant updatedAt) { this.updatedAt = updatedAt; return this; }
        public TotpAccount build() { return new TotpAccount(this); }
    }
}
