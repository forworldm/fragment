package com.example.codepop.storage.sql;

import java.util.function.Function;

/**
 * Owns a database connection and serializes transaction callbacks. A callback
 * sees one consistent snapshot; exceptions roll back all its writes. Nested
 * transactions are rejected. Sessions must not escape the callback or thread.
 */
public interface SqlDatabase extends AutoCloseable {
    <T> T transaction(Function<SqlSession, T> action);

    @Override
    void close();
}
