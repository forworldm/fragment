package com.example.codepop.ui.common;

/** Explicit separator inspection and cleanup helper for user-entered Base32 text. */
public final class SecretInputHelper {
    private SecretInputHelper() {
    }

    public static boolean hasSeparators(String raw) {
        if (raw == null || raw.isEmpty()) {
            return false;
        }
        for (int offset = 0; offset < raw.length();) {
            int cp = raw.codePointAt(offset);
            offset += Character.charCount(cp);
            if (isSeparator(cp)) {
                return true;
            }
        }
        return false;
    }

    public static String stripSeparators(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        StringBuilder cleaned = new StringBuilder(raw.length());
        for (int offset = 0; offset < raw.length();) {
            int cp = raw.codePointAt(offset);
            offset += Character.charCount(cp);
            if (!isSeparator(cp)) {
                cleaned.appendCodePoint(cp);
            }
        }
        return cleaned.toString();
    }

    private static boolean isSeparator(int codePoint) {
        return codePoint == '-'
                || Character.isWhitespace(codePoint)
                || Character.isSpaceChar(codePoint);
    }
}
