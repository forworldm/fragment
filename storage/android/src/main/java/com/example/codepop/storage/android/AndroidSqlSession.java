package com.example.codepop.storage.android;

import android.database.Cursor;
import android.database.SQLException;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;

import com.example.codepop.storage.StorageException;
import com.example.codepop.storage.sql.SqlRow;
import com.example.codepop.storage.sql.SqlSession;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class AndroidSqlSession implements SqlSession {
    private final SQLiteDatabase database;

    AndroidSqlSession(SQLiteDatabase database) { this.database = database; }

    @Override
    public void execute(String sql, Object... arguments) {
        try (SQLiteStatement statement = database.compileStatement(sql)) {
            for (int i = 0; i < arguments.length; i++) {
                Object value = arguments[i];
                int index = i + 1;
                if (value == null) { statement.bindNull(index); }
                else if (value instanceof String) { statement.bindString(index, (String) value); }
                else if (value instanceof Long || value instanceof Integer) {
                    statement.bindLong(index, ((Number) value).longValue());
                } else if (value instanceof byte[]) { statement.bindBlob(index, (byte[]) value); }
                else { throw new IllegalArgumentException("Unsupported SQL argument type"); }
            }
            statement.execute();
        } catch (SQLException e) { throw AndroidSqlErrors.wrap("SQLite statement failed", e); }
    }

    @Override
    public List<SqlRow> query(String sql, String... arguments) {
        try (Cursor cursor = database.rawQuery(sql, arguments)) {
            List<SqlRow> rows = new ArrayList<>();
            while (cursor.moveToNext()) {
                Map<String, Object> values = new HashMap<>();
                for (int i = 0; i < cursor.getColumnCount(); i++) {
                    Object value;
                    switch (cursor.getType(i)) {
                        case Cursor.FIELD_TYPE_NULL: value = null; break;
                        case Cursor.FIELD_TYPE_INTEGER: value = cursor.getLong(i); break;
                        case Cursor.FIELD_TYPE_FLOAT: value = cursor.getDouble(i); break;
                        case Cursor.FIELD_TYPE_STRING: value = cursor.getString(i); break;
                        case Cursor.FIELD_TYPE_BLOB: value = cursor.getBlob(i); break;
                        default: throw new StorageException("Unsupported SQLite column type");
                    }
                    values.put(cursor.getColumnName(i), value);
                }
                rows.add(new SqlRow(values));
            }
            return rows;
        } catch (SQLException e) { throw AndroidSqlErrors.wrap("SQLite query failed", e); }
    }
}
