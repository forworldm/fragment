package com.example.codepop.storage.sql;

import com.example.codepop.storage.StorageException;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;

/** Detached SQLite values. BLOBs are copied at both boundaries. */
public final class SqlRow {
    private final Map<String, Object> values;

    public SqlRow(Map<String, Object> values) {
        Map<String, Object> copy = new HashMap<>();
        Objects.requireNonNull(values, "values").forEach((name, value) ->
                copy.put(Objects.requireNonNull(name, "name"),
                        value instanceof byte[] ? ((byte[]) value).clone() : value));
        this.values = Collections.unmodifiableMap(copy);
    }

    public String text(String name) {
        Object value = value(name);
        if (value == null || value instanceof String) { return (String) value; }
        throw new StorageException(StorageException.Reason.INVALID_DATA, "Expected a TEXT column");
    }

    public long integer(String name) {
        Object value = value(name);
        if (value instanceof Long || value instanceof Integer) { return ((Number) value).longValue(); }
        throw new StorageException(StorageException.Reason.INVALID_DATA, "Expected an INTEGER column");
    }

    public byte[] bytes(String name) {
        Object value = value(name);
        if (value == null) { return null; }
        if (value instanceof byte[]) { return ((byte[]) value).clone(); }
        throw new StorageException(StorageException.Reason.INVALID_DATA, "Expected a BLOB column");
    }

    private Object value(String name) {
        if (!values.containsKey(name)) {
            throw new StorageException(StorageException.Reason.INVALID_DATA, "Missing result column");
        }
        return values.get(name);
    }
}
