package com.example.codepop.storage.sql;

import com.example.codepop.storage.StorageException;

/** Maps SQLite primary or extended result codes without inspecting exception messages. */
public final class SqliteErrors {
    private SqliteErrors() { }

    public static StorageException wrap(int resultCode, String message, Throwable cause) {
        StorageException.Reason reason;
        switch (resultCode & 0xff) {
            case 5: // SQLITE_BUSY
            case 6: // SQLITE_LOCKED
                reason = StorageException.Reason.DATABASE_BUSY; break;
            case 11: // SQLITE_CORRUPT
            case 26: // SQLITE_NOTADB
                reason = StorageException.Reason.CORRUPT_DATABASE; break;
            case 13: // SQLITE_FULL
                reason = StorageException.Reason.STORAGE_FULL; break;
            case 19: // SQLITE_CONSTRAINT
                reason = StorageException.Reason.CONSTRAINT_VIOLATION; break;
            default:
                reason = StorageException.Reason.DATABASE_ERROR;
        }
        return new StorageException(reason, message, cause);
    }
}
