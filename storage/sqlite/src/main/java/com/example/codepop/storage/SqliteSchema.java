package com.example.codepop.storage;

import com.example.codepop.storage.sql.SqlSession;

import java.time.Instant;

/** Shared schema for Android SQLite and JVM integration tests. */
public final class SqliteSchema {
    public static final int VERSION = 1;

    private SqliteSchema() { }

    /** Called inside a transaction with foreign keys already enabled. No destructive fallback. */
    public static void initialize(SqlSession session) {
        if (session.query("PRAGMA foreign_keys").get(0).integer("foreign_keys") != 1) {
            throw new StorageException("Foreign keys must be enabled before opening storage");
        }
        long version = session.query("PRAGMA user_version").get(0).integer("user_version");
        if (version == VERSION) { return; }
        if (version != 0) {
            throw new StorageException(StorageException.Reason.UNSUPPORTED_SCHEMA, "Unsupported database schema version");
        }
        // Android SQLite creates android_metadata before invoking SQLiteOpenHelper.onCreate.
        if (!session.query("SELECT name FROM sqlite_master WHERE type = 'table' "
                + "AND name NOT GLOB 'sqlite_*' AND name != 'android_metadata'").isEmpty()) {
            throw new StorageException(StorageException.Reason.UNSUPPORTED_SCHEMA, "Unversioned database is not empty");
        }
        session.execute("CREATE TABLE account_groups ("
                + "id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) > 0), "
                + "name_key TEXT NOT NULL COLLATE BINARY UNIQUE CHECK(length(name_key) > 0), "
                + "sort_order INTEGER NOT NULL CHECK(typeof(sort_order) = 'integer'), "
                + "created_at_ms INTEGER NOT NULL CHECK(typeof(created_at_ms) = 'integer'), "
                + "updated_at_ms INTEGER NOT NULL CHECK(typeof(updated_at_ms) = 'integer'))");
        session.execute("CREATE TABLE account_tags ("
                + "id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) > 0), "
                + "name_key TEXT NOT NULL COLLATE BINARY UNIQUE CHECK(length(name_key) > 0), "
                + "created_at_ms INTEGER NOT NULL CHECK(typeof(created_at_ms) = 'integer'), "
                + "updated_at_ms INTEGER NOT NULL CHECK(typeof(updated_at_ms) = 'integer'))");
        session.execute("CREATE TABLE totp_accounts ("
                + "id TEXT NOT NULL PRIMARY KEY, issuer TEXT NOT NULL, label TEXT NOT NULL, "
                + "note TEXT NOT NULL, group_id TEXT REFERENCES account_groups(id) ON DELETE SET NULL, "
                + "algorithm TEXT NOT NULL CHECK(algorithm IN ('SHA1', 'SHA256', 'SHA512')), "
                + "digits INTEGER NOT NULL CHECK(typeof(digits) = 'integer' AND digits BETWEEN 6 AND 8), "
                + "period_seconds INTEGER NOT NULL CHECK(typeof(period_seconds) = 'integer' "
                + "AND period_seconds BETWEEN 1 AND 2147483647), "
                + "initial_time_seconds INTEGER NOT NULL CHECK(typeof(initial_time_seconds) = 'integer' "
                + "AND initial_time_seconds BETWEEN 0 AND " + Instant.MAX.getEpochSecond() + "), "
                + "pinned INTEGER NOT NULL CHECK(typeof(pinned) = 'integer' AND pinned IN (0, 1)), "
                + "sort_order INTEGER NOT NULL CHECK(typeof(sort_order) = 'integer'), "
                + "created_at_ms INTEGER NOT NULL CHECK(typeof(created_at_ms) = 'integer'), "
                + "updated_at_ms INTEGER NOT NULL CHECK(typeof(updated_at_ms) = 'integer'), "
                + "CHECK(length(issuer) > 0 OR length(label) > 0))");
        session.execute("CREATE TABLE account_tag_links ("
                + "account_id TEXT NOT NULL REFERENCES totp_accounts(id) ON DELETE CASCADE, "
                + "tag_id TEXT NOT NULL REFERENCES account_tags(id) ON DELETE CASCADE, "
                + "PRIMARY KEY(account_id, tag_id))");
        session.execute("CREATE TABLE account_secrets ("
                + "account_id TEXT NOT NULL PRIMARY KEY REFERENCES totp_accounts(id) ON DELETE CASCADE, "
                + "encrypted_secret BLOB NOT NULL CHECK(typeof(encrypted_secret) = 'blob' "
                + "AND length(encrypted_secret) > 0))");
        session.execute("CREATE INDEX accounts_group_order ON totp_accounts(group_id, pinned DESC, sort_order)");
        session.execute("CREATE INDEX accounts_order ON totp_accounts(pinned DESC, sort_order)");
        session.execute("CREATE INDEX tag_accounts ON account_tag_links(tag_id, account_id)");
        session.execute("PRAGMA user_version = 1");
    }
}
