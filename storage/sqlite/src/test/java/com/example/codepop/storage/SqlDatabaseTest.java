package com.example.codepop.storage;

import com.example.codepop.accounts.AccountGroup;
import com.example.codepop.storage.sql.SqlRow;
import com.example.codepop.storage.sql.SqlSession;
import com.example.codepop.storage.sql.SqliteErrors;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;

public class SqlDatabaseTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();
    private JdbcTestDatabase database;

    @Before
    public void open() throws Exception { database = new JdbcTestDatabase(temporary.newFile("lifecycle.db")); }

    @After
    public void close() { database.close(); }

    @Test
    public void sessionAndWriterCannotEscapeTransactionScope() throws Exception {
        AtomicReference<SqlSession> session = new AtomicReference<>();
        database.transaction(scoped -> { session.set(scoped); return null; });
        assertThrows(IllegalStateException.class, () -> session.get().query("SELECT 1"));
        SqliteAccountStore store = new SqliteAccountStore(database, new TestKeys().cipher());
        AtomicReference<AccountWriter> writer = new AtomicReference<>();
        store.write(writer::set);
        assertThrows(IllegalStateException.class, () -> writer.get().deleteAccount(UUID.randomUUID()));
        database.transaction(scoped -> {
            assertThrows(IllegalStateException.class, () -> session.get().query("SELECT 1"));
            return null;
        });
    }

    @Test
    public void sessionAndWriterRejectUseFromOtherThread() throws Exception {
        SqliteAccountStore store = new SqliteAccountStore(database, new TestKeys().cipher());
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            database.transaction(session -> {
                await(executor.submit(() -> assertThrows(IllegalStateException.class, () -> session.query("SELECT 1"))));
                return null;
            });
            store.write(writer -> await(executor.submit(() ->
                    assertThrows(IllegalStateException.class, () -> writer.deleteTag(UUID.randomUUID())))));
        } finally { executor.shutdownNow(); }
    }

    @Test
    public void nestedTransactionsAndCloseDuringTransactionAreRejected() {
        database.transaction(session -> {
            assertThrows(IllegalStateException.class, () -> database.transaction(inner -> null));
            assertThrows(IllegalStateException.class, database::close);
            return null;
        });
        database.close();
        database.close();
        assertThrows(IllegalStateException.class, () -> database.transaction(session -> null));
    }

    @Test
    public void caughtSqlFailurePoisonsTransactionAndConnectionRemainsUsable() {
        assertThrows(StorageException.class, () -> database.transaction(session -> {
            session.execute("CREATE TABLE aborted (id INTEGER)");
            try { session.execute("INSERT INTO nonexistent VALUES (1)"); }
            catch (StorageException expected) { /* Deliberately caught. */ }
            return null;
        }));
        assertTrue(database.transaction(session -> session.query(
                "SELECT name FROM sqlite_master WHERE name = 'aborted'")).isEmpty());
        database.transaction(session -> { SqliteSchema.initialize(session); return null; });
    }

    @Test
    public void unversionedNonemptyDatabaseIsNotOverwritten() {
        database.transaction(session -> {
            session.execute("CREATE TABLE android_metadata (locale TEXT)");
            session.execute("CREATE TABLE external_data (value TEXT)");
            return null;
        });
        assertThrows(StorageException.class, () -> database.transaction(session -> {
            SqliteSchema.initialize(session); return null;
        }));
        assertEquals(1, database.transaction(session -> session.query(
                "SELECT name FROM sqlite_master WHERE name = 'external_data'")).size());
        assertEquals(0, (long) database.transaction(session -> session.query(
                "PRAGMA user_version").get(0).integer("user_version")));
    }

    @Test
    public void androidMetadataAloneCountsAsEmptyDatabase() {
        database.transaction(session -> {
            session.execute("CREATE TABLE android_metadata (locale TEXT)");
            session.execute("INSERT INTO android_metadata VALUES ('en_US')");
            return null;
        });
        database.transaction(session -> { SqliteSchema.initialize(session); return null; });
        assertEquals(SqliteSchema.VERSION, (long) database.transaction(session -> session.query(
                "PRAGMA user_version").get(0).integer("user_version")));
        assertEquals("en_US", database.transaction(session -> session.query(
                "SELECT locale FROM android_metadata").get(0).text("locale")));
    }

    @Test
    public void schemaRequiresForeignKeyEnforcement() {
        database.execute("PRAGMA foreign_keys = OFF");
        assertThrows(StorageException.class, () -> database.transaction(session -> {
            SqliteSchema.initialize(session); return null;
        }));
    }

    @Test
    public void detachedRowsDefensivelyCopyBlobsAndRejectWrongColumnTypes() {
        byte[] blob = {1, 2};
        Map<String, Object> values = new HashMap<>();
        values.put("blob", blob); values.put("text", "value"); values.put("integer", Long.MAX_VALUE);
        values.put("null", null); values.put("float", 2.5);
        SqlRow row = new SqlRow(values);
        blob[0] = 9;
        values.clear();
        byte[] result = row.bytes("blob"); result[0] = 7;
        assertArrayEquals(new byte[] {1, 2}, row.bytes("blob"));
        assertEquals("value", row.text("text"));
        assertEquals(Long.MAX_VALUE, row.integer("integer"));
        assertNull(row.text("null"));
        assertNull(row.bytes("null"));
        assertThrows(StorageException.class, () -> row.integer("null"));
        assertThrows(StorageException.class, () -> row.integer("float"));
        assertThrows(StorageException.class, () -> row.text("blob"));
        assertThrows(StorageException.class, () -> row.bytes("text"));
        assertThrows(StorageException.class, () -> row.text("absent"));
    }

    @Test
    public void actualDatabaseBusyErrorIsTypedAndDoesNotLoseCommittedRows() throws Exception {
        database.transaction(session -> { session.execute("CREATE TABLE lock_probe (id INTEGER)"); return null; });
        try (JdbcTestDatabase other = new JdbcTestDatabase(temporary.getRoot().toPath().resolve("lifecycle.db").toFile())) {
            other.execute("PRAGMA busy_timeout = 1");
            database.transaction(session -> {
                session.execute("INSERT INTO lock_probe VALUES (1)");
                StorageException failure = assertThrows(StorageException.class, () -> other.transaction(second -> {
                    second.execute("INSERT INTO lock_probe VALUES (2)"); return null;
                }));
                assertEquals(StorageException.Reason.DATABASE_BUSY, failure.getReason());
                return null;
            });
            other.transaction(session -> { session.execute("INSERT INTO lock_probe VALUES (2)"); return null; });
            assertEquals(2, database.transaction(session -> session.query("SELECT id FROM lock_probe")).size());
        }
    }

    @Test
    public void actualDatabaseFullErrorIsTypedAndLeavesNoPartialRow() {
        database.transaction(session -> { session.execute("CREATE TABLE payload (value BLOB)"); return null; });
        long pages = database.query("PRAGMA page_count").get(0).integer("page_count");
        database.execute("PRAGMA max_page_count = " + (pages + 1));
        StorageException failure = assertThrows(StorageException.class, () -> database.transaction(session -> {
            session.execute("INSERT INTO payload VALUES (zeroblob(1048576))"); return null;
        }));
        assertEquals(StorageException.Reason.STORAGE_FULL, failure.getReason());
        assertTrue(database.query("SELECT value FROM payload").isEmpty());
    }

    @Test
    public void resultCodeClassificationKeepsCauseAndDoesNotParseMessages() {
        Throwable cause = new IllegalStateException("Test cause");
        StorageException failure = SqliteErrors.wrap(787, "Unrelated wording", cause);
        assertEquals(StorageException.Reason.CONSTRAINT_VIOLATION, failure.getReason());
        assertSame(cause, failure.getCause());
        assertEquals(StorageException.Reason.CORRUPT_DATABASE, SqliteErrors.wrap(26, "Test", cause).getReason());
        assertEquals(StorageException.Reason.DATABASE_ERROR, SqliteErrors.wrap(1, "UNIQUE constraint", cause).getReason());
    }

    @Test
    public void concurrentCallbacksAreSerializedWithoutLostWrites() throws Exception {
        SqliteAccountStore store = new SqliteAccountStore(database, new TestKeys().cipher());
        ExecutorService executor = Executors.newFixedThreadPool(4);
        try {
            Future<?>[] results = new Future<?>[4];
            for (int worker = 0; worker < 4; worker++) {
                int offset = worker * 10;
                results[worker] = executor.submit(() -> {
                    for (int i = 0; i < 10; i++) {
                        int number = offset + i;
                        AccountGroup group = new AccountGroup(new UUID(0, number), "group-" + number,
                                number, Instant.EPOCH, Instant.EPOCH);
                        store.write(writer -> writer.createGroup(group));
                    }
                });
            }
            for (Future<?> result : results) { result.get(10, TimeUnit.SECONDS); }
            assertEquals(40, store.loadCatalog().getOrderedGroups().size());
        } finally { executor.shutdownNow(); }
    }

    private static void await(Future<?> result) {
        try { result.get(5, TimeUnit.SECONDS); }
        catch (Exception e) { throw new AssertionError(e); }
    }
}
