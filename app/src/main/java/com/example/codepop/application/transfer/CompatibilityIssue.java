package com.example.codepop.application.transfer;



public final class CompatibilityIssue {
    public enum Kind { PERIOD, INITIAL_TIME, DIGITS }

    public final Kind kind;
    public final long value;

    public CompatibilityIssue(Kind kind, long value) {
        this.kind = kind;
        this.value = value;
    }
}
