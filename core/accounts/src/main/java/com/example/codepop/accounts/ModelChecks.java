package com.example.codepop.accounts;

import java.time.Instant;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

final class ModelChecks {
    private ModelChecks() {
    }

    static Instant timestamp(Instant time) {
        Objects.requireNonNull(time, "time");
        // Persistence uses signed Unix milliseconds; reject lossy conversions.
        if (time.getNano() % 1_000_000 != 0) {
            throw new IllegalArgumentException("metadata timestamps require millisecond precision");
        }
        try {
            time.toEpochMilli();
        } catch (ArithmeticException e) {
            throw new IllegalArgumentException("metadata timestamp exceeds Unix millisecond range", e);
        }
        return time;
    }

    static Set<UUID> ids(Collection<UUID> ids) {
        Objects.requireNonNull(ids, "ids");
        Set<UUID> copy = new LinkedHashSet<>();
        for (UUID id : ids) {
            copy.add(Objects.requireNonNull(id, "id"));
        }
        return Collections.unmodifiableSet(copy);
    }
}
