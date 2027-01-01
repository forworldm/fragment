package com.example.codepop.accounts;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Objects;

/** Shared normalization for names, query terms, and searchable metadata. */
public final class SearchText {
    private SearchText() {
    }

    /**
     * NFKC, locale-independent lowercase, and collapsed Unicode whitespace.
     * This is substring normalization, not transliteration or full case folding.
     */
    public static String normalize(String text) {
        String compatible = Normalizer.normalize(Objects.requireNonNull(text, "text"),
                Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        StringBuilder result = new StringBuilder();
        boolean space = false;
        for (int offset = 0; offset < compatible.length();) {
            int codePoint = compatible.codePointAt(offset);
            offset += Character.charCount(codePoint);
            if (Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint)) {
                space = result.length() > 0;
            } else {
                if (space) {
                    result.append(' ');
                    space = false;
                }
                result.appendCodePoint(codePoint);
            }
        }
        return result.toString();
    }

    static String strip(String text) {
        Objects.requireNonNull(text, "text");
        int start = 0;
        int end = text.length();
        while (start < end && isSpace(text.codePointAt(start))) {
            start += Character.charCount(text.codePointAt(start));
        }
        while (end > start && isSpace(text.codePointBefore(end))) {
            end -= Character.charCount(text.codePointBefore(end));
        }
        return text.substring(start, end);
    }

    private static boolean isSpace(int codePoint) {
        return Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint);
    }

    static String requireName(String name) {
        String stripped = strip(name);
        if (normalize(stripped).isEmpty()) {
            throw new IllegalArgumentException("name must not be blank");
        }
        return stripped;
    }
}
