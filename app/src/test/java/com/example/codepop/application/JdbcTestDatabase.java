package com.example.codepop.application;

import com.example.codepop.storage.sql.SqlRow;
import com.example.codepop.storage.sql.SqlSession;
import com.example.codepop.storage.sql.SqliteErrors;
import com.example.codepop.storage.sql.TransactionalSqlDatabase;

import java.io.File;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Real SQLite, with only the driver-specific operations replaced on the JVM. */
final class JdbcTestDatabase extends TransactionalSqlDatabase implements SqlSession {
    private final Connection connection;
    final List<String> queries = new ArrayList<>();

    JdbcTestDatabase(File file) throws SQLException {
        connection = DriverManager.getConnection("jdbc:sqlite:" + file.getAbsolutePath());
        execute("PRAGMA foreign_keys = ON");
    }

    @Override
    protected void beginTransaction() {
        try {
            connection.setAutoCommit(false);
        } catch (SQLException e) {
            throw SqliteErrors.wrap(e.getErrorCode(), "Cannot begin JDBC transaction", e);
        }
    }

    @Override
    protected void endTransaction(boolean successful) {
        try {
            if (successful) {
                connection.commit();
            } else {
                connection.rollback();
            }
        } catch (SQLException e) {
            try {
                connection.rollback();
            } catch (SQLException rollbackFailure) {
                e.addSuppressed(rollbackFailure);
            }
            throw SqliteErrors.wrap(e.getErrorCode(), "Cannot finish JDBC transaction", e);
        } finally {
            try {
                connection.setAutoCommit(true);
            } catch (SQLException e) {
                throw SqliteErrors.wrap(e.getErrorCode(), "Cannot reset JDBC transaction", e);
            }
        }
    }

    @Override
    protected SqlSession session() {
        return this;
    }

    @Override
    protected void closeDatabase() {
        try {
            connection.close();
        } catch (SQLException e) {
            throw SqliteErrors.wrap(e.getErrorCode(), "Cannot close JDBC database", e);
        }
    }

    @Override
    public void execute(String sql, Object... arguments) {
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            for (int i = 0; i < arguments.length; i++) {
                statement.setObject(i + 1, arguments[i]);
            }
            statement.execute();
        } catch (SQLException e) {
            throw SqliteErrors.wrap(e.getErrorCode(), "SQLite statement failed", e);
        }
    }

    @Override
    public List<SqlRow> query(String sql, String... arguments) {
        queries.add(sql);
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            for (int i = 0; i < arguments.length; i++) {
                statement.setString(i + 1, arguments[i]);
            }
            try (ResultSet result = statement.executeQuery()) {
                List<SqlRow> rows = new ArrayList<>();
                ResultSetMetaData metadata = result.getMetaData();
                while (result.next()) {
                    Map<String, Object> values = new HashMap<>();
                    for (int i = 1; i <= metadata.getColumnCount(); i++) {
                        values.put(metadata.getColumnLabel(i), result.getObject(i));
                    }
                    rows.add(new SqlRow(values));
                }
                return rows;
            }
        } catch (SQLException e) {
            throw SqliteErrors.wrap(e.getErrorCode(), "SQLite query failed", e);
        }
    }
}
