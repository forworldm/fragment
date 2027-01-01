package com.example.codepop.storage.sql;

import com.example.codepop.storage.StorageException;

import java.util.List;
import java.util.Objects;
import java.util.function.Function;

/** Shared transaction and scope lifecycle; drivers only supply connection primitives. */
public abstract class TransactionalSqlDatabase implements SqlDatabase {
    private boolean inTransaction;
    private boolean closed;

    protected abstract void beginTransaction();
    protected abstract void endTransaction(boolean successful);
    protected abstract SqlSession session();
    protected abstract void closeDatabase();

    @Override
    public final synchronized <T> T transaction(Function<SqlSession, T> action) {
        Objects.requireNonNull(action, "action");
        if (closed) { throw new IllegalStateException("Database is closed"); }
        if (inTransaction) { throw new IllegalStateException("Nested transactions are not supported"); }
        beginTransaction();
        inTransaction = true;
        ScopedSession scope = null;
        Throwable failure = null;
        boolean successful = false;
        try {
            scope = new ScopedSession(Objects.requireNonNull(session(), "session"));
            T result = action.apply(scope);
            scope.requireSuccessful();
            successful = true;
            return result;
        } catch (RuntimeException | Error e) {
            failure = e;
            throw e;
        } finally {
            if (scope != null) { scope.active = false; }
            try {
                endTransaction(successful);
            } catch (RuntimeException | Error e) {
                if (failure == null) { throw e; }
                failure.addSuppressed(e);
            } finally {
                inTransaction = false;
            }
        }
    }

    @Override
    public final synchronized void close() {
        if (inTransaction) { throw new IllegalStateException("Cannot close during a transaction"); }
        if (!closed) {
            closed = true;
            closeDatabase();
        }
    }

    private static final class ScopedSession implements SqlSession {
        private final SqlSession delegate;
        private final Thread owner = Thread.currentThread();
        private boolean active = true;
        private boolean failed;

        private ScopedSession(SqlSession delegate) { this.delegate = delegate; }

        @Override
        public void execute(String sql, Object... arguments) {
            requireSuccessful();
            try { delegate.execute(sql, arguments); }
            catch (RuntimeException | Error e) { failed = true; throw e; }
        }

        @Override
        public List<SqlRow> query(String sql, String... arguments) {
            requireSuccessful();
            try { return delegate.query(sql, arguments); }
            catch (RuntimeException | Error e) { failed = true; throw e; }
        }

        private void requireSuccessful() {
            if (!active || owner != Thread.currentThread()) {
                throw new IllegalStateException("Session is valid only on its transaction callback thread");
            }
            if (failed) {
                throw new StorageException(StorageException.Reason.TRANSACTION_ABORTED,
                        "A failed statement requires transaction rollback");
            }
        }
    }
}
