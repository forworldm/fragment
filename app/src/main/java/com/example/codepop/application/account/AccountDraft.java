package com.example.codepop.application.account;

import com.example.codepop.accounts.TotpAccount;
import com.example.codepop.totp.TotpParameters;

import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

/** Explicitly editable fields. Identity, creation time, secret and sort order are not part of a metadata edit. */
public final class AccountDraft {
    private final String issuer;
    private final String label;
    private final String note;
    private final UUID groupId;
    private final Set<UUID> tagIds;
    private final TotpParameters parameters;
    private final boolean pinned;

    public AccountDraft(String issuer, String label, String note, UUID groupId, Set<UUID> tagIds,
            TotpParameters parameters, boolean pinned) {
        this.issuer = issuer;
        this.label = label;
        this.note = note;
        this.groupId = groupId;
        this.tagIds = Collections.unmodifiableSet(new LinkedHashSet<>(tagIds));
        this.parameters = parameters;
        this.pinned = pinned;
    }

    public TotpAccount create(UUID id, Instant now, long sortOrder) {
        return apply(TotpAccount.builder(id, label, now).sortOrder(sortOrder), now);
    }

    public TotpAccount applyTo(TotpAccount latest, Instant now) {
        return apply(latest.toBuilder(), now);
    }

    private TotpAccount apply(TotpAccount.Builder builder, Instant now) {
        return builder.issuer(issuer)
                .label(label)
                .note(note)
                .groupId(groupId)
                .tagIds(tagIds)
                .parameters(parameters)
                .pinned(pinned)
                .updatedAt(now)
                .build();
    }
}
