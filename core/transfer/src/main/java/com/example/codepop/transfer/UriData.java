package com.example.codepop.transfer;

import java.util.Arrays;
import java.util.Base64;

final class UriData {
    private static final char[] HEX = "0123456789ABCDEF".toCharArray();

    private UriData() {
    }

    static byte[] decode(String uri) {
        int fragment = uri.indexOf('#');
        if (fragment >= 0) {
            uri = uri.substring(0, fragment);
        }

        int query = uri.indexOf('?');
        if (query < 0) {
            throw TransferLimits.invalid();
        }

        String location = uri.substring(0, query);
        if (!location.equalsIgnoreCase("otpauth-migration://offline")
                && !location.equalsIgnoreCase("otpauth-migration://offline/")) {
            throw TransferLimits.invalid();
        }

        String encoded = null;
        for (String pair : uri.substring(query + 1).split("&", -1)) {
            int equals = pair.indexOf('=');
            if (equals <= 0) {
                throw TransferLimits.invalid();
            }
            String key = pair.substring(0, equals);
            if (!key.equals("data")) {
                throw new TransferException(TransferException.Reason.UNSUPPORTED_FIELD);
            }
            if (encoded != null) {
                throw TransferLimits.invalid();
            }
            encoded = pair.substring(equals + 1);
        }
        if (encoded == null) {
            throw TransferLimits.invalid();
        }

        byte[] decoded = new byte[encoded.length()];
        int size = 0;

        try {
            for (int i = 0; i < encoded.length(); i++) {
                char value = encoded.charAt(i);
                if (value == '%') {
                    if (i + 2 >= encoded.length()) {
                        throw TransferLimits.invalid();
                    }
                    int high = hex(encoded.charAt(++i));
                    int low = hex(encoded.charAt(++i));
                    if (high < 0 || low < 0) {
                        throw TransferLimits.invalid();
                    }
                    value = (char) ((high << 4) | low);
                }

                if (value > 127) {
                    throw TransferLimits.invalid();
                }
                decoded[size++] = (byte) value; // '+' remains '+': this is URI decoding, not form decoding.
            }

            byte[] base64 = Arrays.copyOf(decoded, size);

            try {
                return Base64.getDecoder().decode(base64);
            } catch (IllegalArgumentException e) {
                throw TransferLimits.invalid();
            } finally {
                Arrays.fill(base64, (byte) 0);
            }
        } finally {
            Arrays.fill(decoded, (byte) 0);
        }
    }

    static String encode(byte[] payload) {
        byte[] base64 = Base64.getEncoder().encode(payload);
        StringBuilder result = new StringBuilder("otpauth-migration://offline?data=");

        try {
            for (byte next : base64) {
                int value = next & 0xff;
                if (value == '+' || value == '/' || value == '=') {
                    result.append('%').append(HEX[value >>> 4]).append(HEX[value & 15]);
                } else {
                    result.append((char) value);
                }
            }

            return result.toString();
        } finally {
            Arrays.fill(base64, (byte) 0);
        }
    }

    private static int hex(char value) {
        if (value >= '0' && value <= '9') {
            return value - '0';
        }
        if (value >= 'a' && value <= 'f') {
            return value - 'a' + 10;
        }
        if (value >= 'A' && value <= 'F') {
            return value - 'A' + 10;
        }

        return -1;
    }
}
