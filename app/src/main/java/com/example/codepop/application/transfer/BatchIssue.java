package com.example.codepop.application.transfer;



/** Structured diagnostics for the batches supplied by the user. */
public final class BatchIssue {
    public enum Kind { SIZE_MISMATCH, INVALID_INDEX, DUPLICATE_INDEX, MISSING_PARTS }

    public final Kind kind;
    public final int batchId;
    public final int actual;
    public final int expected;

    public BatchIssue(Kind kind, int batchId, int actual, int expected) {
        this.kind = kind;
        this.batchId = batchId;
        this.actual = actual;
        this.expected = expected;
    }
}
