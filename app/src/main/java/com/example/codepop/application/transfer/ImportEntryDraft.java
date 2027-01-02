package com.example.codepop.application.transfer;

import com.example.codepop.accounts.SearchText;
import com.example.codepop.totp.OtpAlgorithm;

import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

/** Mutable review item owned by ImportSession; closes and wipes its secret buffer after use. */
public final class ImportEntryDraft implements AutoCloseable {
    public enum ConflictResolution { CREATE_NEW, OVERWRITE, SKIP }

    public enum Issue {
        NONE, EMPTY_SECRET, INVALID_SOURCE_TYPE, UNSUPPORTED_ALGORITHM,
        INVALID_DIGITS, INVALID_PERIOD, MISSING_ALGORITHM, MISSING_DIGITS,
        MISSING_PERIOD, MISSING_T0, INVALID_T0, BLANK_IDENTITY
    }

    private final UUID sourceId;
    private final byte[] secret;
    private final String rawSummary;
    private final Issue sourceIssue;
    private final boolean possibleDuplicate;
    private final boolean idConflict;

    public boolean selected;
    public String issuer;
    public String label;
    public String note;
    public OtpAlgorithm algorithm;
    public Integer digits;
    public Integer periodSeconds;
    public Long initialTimeSeconds;
    public UUID groupId;
    public Set<UUID> tagIds = new LinkedHashSet<>();
    public boolean pinned;
    public Long explicitSortOrder;
    public Instant explicitCreatedAt;
    public Instant explicitUpdatedAt;
    public ConflictResolution conflictResolution;
    private boolean closed;

    ImportEntryDraft(
            UUID sourceId,
            byte[] secret,
            String rawSummary,
            Issue sourceIssue,
            boolean idConflict,
            boolean possibleDuplicate,
            String issuer,
            String label,
            String note,
            OtpAlgorithm algorithm,
            Integer digits,
            Integer periodSeconds,
            Long initialTimeSeconds
    ) {
        this.sourceId = sourceId;
        this.secret = secret == null ? new byte[0] : secret.clone();
        this.rawSummary = rawSummary == null ? "" : rawSummary;
        this.sourceIssue = sourceIssue == null ? Issue.NONE : sourceIssue;
        this.idConflict = idConflict;
        this.possibleDuplicate = possibleDuplicate;
        this.issuer = issuer == null ? "" : issuer;
        this.label = label == null ? "" : label;
        this.note = note == null ? "" : note;
        this.algorithm = algorithm;
        this.digits = digits;
        this.periodSeconds = periodSeconds;
        this.initialTimeSeconds = initialTimeSeconds;
        // Safe non-destructive defaults: existing ID conflicts default to SKIP until user decides.
        this.conflictResolution = idConflict ? ConflictResolution.SKIP : ConflictResolution.CREATE_NEW;
        this.selected = !idConflict && blockingIssue() == Issue.NONE;
    }

    public UUID getSourceId() { return sourceId; }
    public String getRawSummary() { return rawSummary; }
    public Issue getSourceIssue() { return sourceIssue; }
    public boolean isIdConflict() { return idConflict; }
    public boolean isPossibleDuplicate() { return possibleDuplicate; }

    public byte[] copySecret() {
        if (closed) {
            throw new IllegalStateException("Import entry is closed");
        }
        return secret.clone();
    }

    public boolean hasSecret() {
        return !closed && secret.length > 0;
    }

    /** Returns the first blocking issue preventing creation of a TotpAccount, or Issue.NONE. */
    public Issue blockingIssue() {
        if (hasUnfixableSourceIssue()) {
            return sourceIssue;
        }
        if (secret.length == 0) {
            return Issue.EMPTY_SECRET;
        }
        if (SearchText.normalize(issuer).isEmpty() && SearchText.normalize(label).isEmpty()) {
            return Issue.BLANK_IDENTITY;
        }
        if (algorithm == null) {
            return Issue.MISSING_ALGORITHM;
        }
        if (digits == null) {
            return Issue.MISSING_DIGITS;
        }
        if (digits < 6 || digits > 8) {
            return Issue.INVALID_DIGITS;
        }
        if (periodSeconds == null) {
            return Issue.MISSING_PERIOD;
        }
        if (periodSeconds <= 0) {
            return Issue.INVALID_PERIOD;
        }
        if (initialTimeSeconds == null) {
            return Issue.MISSING_T0;
        }
        if (initialTimeSeconds < 0 || initialTimeSeconds > Instant.MAX.getEpochSecond()) {
            return Issue.INVALID_T0;
        }
        return Issue.NONE;
    }

    /** Explicitly splits "Issuer:account" into issuer and label when requested by the user. */
    public boolean canSplitLabelOnColon() {
        return issuer.trim().isEmpty() && label.indexOf(':') > 0 && label.indexOf(':') < label.length() - 1;
    }

    public boolean splitLabelOnColon() {
        if (!canSplitLabelOnColon()) {
            return false;
        }
        int idx = label.indexOf(':');
        issuer = label.substring(0, idx).trim();
        label = label.substring(idx + 1).trim();
        return true;
    }

    public boolean hasUnfixableSourceIssue() {
        return sourceIssue == Issue.EMPTY_SECRET || sourceIssue == Issue.INVALID_SOURCE_TYPE
                || sourceIssue == Issue.UNSUPPORTED_ALGORITHM;
    }

    @Override
    public void close() {
        Arrays.fill(secret, (byte) 0);
        closed = true;
    }
}
