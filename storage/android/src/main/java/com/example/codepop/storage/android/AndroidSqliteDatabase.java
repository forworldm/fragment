package com.example.codepop.storage.android;

import android.content.Context;
import android.database.SQLException;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import com.example.codepop.storage.SqliteSchema;
import com.example.codepop.storage.StorageException;
import com.example.codepop.storage.sql.SqlSession;
import com.example.codepop.storage.sql.TransactionalSqlDatabase;

import java.io.File;

final class AndroidSqliteDatabase extends TransactionalSqlDatabase {
    private final SQLiteOpenHelper helper;
    private SQLiteDatabase database;

    AndroidSqliteDatabase(Context context, File file) {
        helper = new SQLiteOpenHelper(context, file.getAbsolutePath(), null, SqliteSchema.VERSION,
                db -> { throw new StorageException(StorageException.Reason.CORRUPT_DATABASE,
                        "SQLite corruption detected; database preserved"); }) {
            @Override
            public void onConfigure(SQLiteDatabase db) { db.setForeignKeyConstraintsEnabled(true); }

            @Override
            public void onCreate(SQLiteDatabase db) { SqliteSchema.initialize(new AndroidSqlSession(db)); }

            @Override
            public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
                throw new StorageException(StorageException.Reason.UNSUPPORTED_SCHEMA,
                        "No migration is defined for this schema version");
            }

            @Override
            public void onDowngrade(SQLiteDatabase db, int oldVersion, int newVersion) {
                throw new StorageException(StorageException.Reason.UNSUPPORTED_SCHEMA,
                        "Database downgrade is not supported");
            }
        };
    }

    @Override
    protected void beginTransaction() {
        try {
            database = helper.getWritableDatabase();
            database.beginTransactionNonExclusive();
        } catch (SQLException e) { throw AndroidSqlErrors.wrap("Cannot begin SQLite transaction", e); }
    }

    @Override
    protected void endTransaction(boolean successful) {
        try {
            try {
                if (successful) { database.setTransactionSuccessful(); }
            } finally { database.endTransaction(); }
        } catch (SQLException e) { throw AndroidSqlErrors.wrap("Cannot finish SQLite transaction", e); }
    }

    @Override
    protected SqlSession session() { return new AndroidSqlSession(database); }

    @Override
    protected void closeDatabase() {
        try { helper.close(); }
        catch (SQLException e) { throw AndroidSqlErrors.wrap("Cannot close SQLite database", e); }
    }
}
