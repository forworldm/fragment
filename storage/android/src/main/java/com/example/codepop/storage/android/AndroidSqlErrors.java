package com.example.codepop.storage.android;

import android.database.SQLException;
import android.database.sqlite.SQLiteConstraintException;
import android.database.sqlite.SQLiteDatabaseCorruptException;
import android.database.sqlite.SQLiteDatabaseLockedException;
import android.database.sqlite.SQLiteFullException;
import android.database.sqlite.SQLiteTableLockedException;

import com.example.codepop.storage.StorageException;
import com.example.codepop.storage.sql.SqliteErrors;

/** Android exposes typed SQLite exceptions rather than a public extended result code. */
final class AndroidSqlErrors {
    private AndroidSqlErrors() { }

    static StorageException wrap(String message, SQLException cause) {
        int code = 0;
        if (cause instanceof SQLiteConstraintException) { code = 19; }
        else if (cause instanceof SQLiteDatabaseCorruptException) { code = 11; }
        else if (cause instanceof SQLiteFullException) { code = 13; }
        else if (cause instanceof SQLiteDatabaseLockedException || cause instanceof SQLiteTableLockedException) {
            code = 5;
        }
        return SqliteErrors.wrap(code, message, cause);
    }
}
