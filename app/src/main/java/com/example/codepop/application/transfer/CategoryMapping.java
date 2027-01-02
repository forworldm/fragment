package com.example.codepop.application.transfer;

import com.example.codepop.accounts.SearchText;

import java.time.Instant;
import java.util.UUID;

/** User-controlled conflict mapping for a group or tag restored from a CPBK v1 archive. */
public final class CategoryMapping {
    public enum Kind { GROUP, TAG }
    public enum Conflict { NONE, SAME_ID, SAME_NAME }
    public enum Action { UNDECIDED, CREATE, REUSE_EXISTING, RENAME }

    public final Kind kind;
    public final UUID sourceId;
    // Review references never identify a local database category.
    public final UUID referenceId = UUID.randomUUID();
    public final String sourceName;
    public final long sortOrder;
    public final Instant createdAt;
    public final Instant updatedAt;
    public final Conflict conflict;
    public final UUID existingId;
    public final String existingName;

    public Action action;
    public String customName;

    public CategoryMapping(
            Kind kind,
            UUID sourceId,
            String sourceName,
            long sortOrder,
            Instant createdAt,
            Instant updatedAt,
            Conflict conflict,
            UUID existingId,
            String existingName
    ) {
        this.kind = kind;
        this.sourceId = sourceId;
        this.sourceName = sourceName;
        this.sortOrder = sortOrder;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
        this.conflict = conflict;
        this.existingId = existingId;
        this.existingName = existingName;
        this.action = conflict == Conflict.NONE ? Action.CREATE : Action.UNDECIDED;
        this.customName = sourceName;
    }

    public String effectiveName() {
        String candidate = action == Action.RENAME ? customName : sourceName;
        return candidate == null ? "" : candidate.trim();
    }

    public boolean isValid() {
        if (action == Action.UNDECIDED) {
            return false;
        }
        if (action == Action.REUSE_EXISTING) {
            return existingId != null;
        }
        return !SearchText.normalize(effectiveName()).isEmpty();
    }
}
