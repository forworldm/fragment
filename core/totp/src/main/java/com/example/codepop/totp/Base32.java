package com.example.codepop.totp;

import java.util.Objects;

/** RFC 4648 secret encoding/decoding, accepting ASCII lowercase and omitted padding. */
public final class Base32 {
    private static final char[] ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".toCharArray();

    private Base32() {
    }

    /** Encodes raw bytes as uppercase RFC 4648 Base32 without padding. */
    public static String encode(byte[] bytes) {
        Objects.requireNonNull(bytes, "bytes");
        long length = ((long) bytes.length * 8 + 4) / 5;
        if (length > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("Encoded secret is too large");
        }
        StringBuilder text = new StringBuilder((int) length);
        int value = 0;
        int bits = 0;
        for (byte next : bytes) {
            value = (value << 8) | (next & 255);
            bits += 8;
            while (bits >= 5) {
                bits -= 5;
                text.append(ALPHABET[(value >>> bits) & 31]);
            }
        }
        if (bits > 0) {
            text.append(ALPHABET[(value << (5 - bits)) & 31]);
        }
        return text.toString();
    }

    /** Rejects empty input, whitespace, invalid padding, and nonzero unused bits. */
    public static byte[] decode(String encoded) {
        Objects.requireNonNull(encoded, "encoded");
        int paddingStart = encoded.indexOf('=');
        int dataLength = paddingStart < 0 ? encoded.length() : paddingStart;
        int remainder = dataLength % 8;
        if (dataLength == 0 || (remainder != 0 && remainder != 2 && remainder != 4
                && remainder != 5 && remainder != 7)) {
            throw new IllegalArgumentException("Invalid Base32 length");
        }
        if (paddingStart >= 0) {
            int expectedPadding = (8 - remainder) % 8;
            if (expectedPadding == 0 || encoded.length() - dataLength != expectedPadding) {
                throw new IllegalArgumentException("Invalid Base32 padding");
            }
            for (int i = paddingStart; i < encoded.length(); i++) {
                if (encoded.charAt(i) != '=') {
                    throw new IllegalArgumentException("Invalid Base32 padding");
                }
            }
        }
        byte[] decoded = new byte[(int) ((long) dataLength * 5 / 8)];
        int buffer = 0;
        int bits = 0;
        int outputIndex = 0;
        for (int i = 0; i < dataLength; i++) {
            char c = encoded.charAt(i);
            int value;
            if (c >= 'A' && c <= 'Z') {
                value = c - 'A';
            } else if (c >= 'a' && c <= 'z') {
                value = c - 'a';
            } else if (c >= '2' && c <= '7') {
                value = c - '2' + 26;
            } else {
                throw new IllegalArgumentException("Invalid Base32 character");
            }
            buffer = (buffer << 5) | value;
            bits += 5;
            if (bits >= 8) {
                bits -= 8;
                decoded[outputIndex++] = (byte) (buffer >>> bits);
                buffer &= (1 << bits) - 1;
            }
        }
        if (buffer != 0) {
            throw new IllegalArgumentException("Nonzero Base32 padding bits");
        }
        return decoded;
    }
}
