package com.example.codepop.storage.sql;

import java.util.List;

/** Minimal SQLite operations, with bound values rather than SQL interpolation. */
public interface SqlSession {
    /** Supports null, String, Long/Integer, and byte[] arguments. */
    void execute(String sql, Object... arguments);

    /** Materializes rows and releases the underlying cursor before returning. */
    List<SqlRow> query(String sql, String... arguments);
}
