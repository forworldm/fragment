package com.example.codepop.transfer;

import com.example.codepop.totp.Base32;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** Decodes platform Key URIs while retaining optional fields and vendor parameters. */
public final class OtpAuthUriCodec {
    private static final String SCHEME = "otpauth://";

    public OtpAuthUri decode(String uri) {
        if (uri == null) {
            throw TransferLimits.invalid();
        }
        String trimmed = uri.trim();
        if (trimmed.length() > TransferLimits.MAX_INPUT_BYTES) {
            throw TransferLimits.exceeded();
        }
        if (trimmed.length() < SCHEME.length()
                || !trimmed.substring(0, SCHEME.length()).equalsIgnoreCase(SCHEME)) {
            throw TransferLimits.invalid();
        }

        String rest = trimmed.substring(SCHEME.length());
        int fragment = rest.indexOf('#');
        if (fragment >= 0) {
            rest = rest.substring(0, fragment);
        }

        int queryIndex = rest.indexOf('?');
        String authorityAndPath = queryIndex >= 0 ? rest.substring(0, queryIndex) : rest;
        String query = queryIndex >= 0 ? rest.substring(queryIndex + 1) : "";

        int slashIndex = authorityAndPath.indexOf('/');
        String type = (slashIndex >= 0 ? authorityAndPath.substring(0, slashIndex) : authorityAndPath)
                .toLowerCase(Locale.ROOT);
        if (type.isEmpty()) {
            throw TransferLimits.invalid();
        }

        String rawLabel = slashIndex >= 0 ? authorityAndPath.substring(slashIndex + 1) : "";
        String decodedLabel = percentDecode(rawLabel);

        Map<String, String> params = parseQuery(query);
        String rawSecret = params.remove("secret");
        if (rawSecret == null) {
            throw TransferLimits.invalid();
        }

        byte[] secret;
        if (rawSecret.trim().isEmpty()) {
            secret = new byte[0];
        } else {
            try {
                secret = Base32.decode(rawSecret.trim());
            } catch (IllegalArgumentException e) {
                throw TransferLimits.invalid();
            }
        }

        try {
            String queryIssuer = params.remove("issuer");
            String algorithm = params.remove("algorithm");
            Integer digits = parseInteger(params.remove("digits"));
            Integer period = parseInteger(params.remove("period"));
            Long counter = parseLong(params.remove("counter"));

            String issuer = "";
            String label = decodedLabel;
            int colonIndex = decodedLabel.indexOf(':');
            if (colonIndex > 0) {
                String prefix = decodedLabel.substring(0, colonIndex).trim();
                String accountPart = decodedLabel.substring(colonIndex + 1).trim();
                if (queryIssuer == null || queryIssuer.trim().isEmpty()) {
                    issuer = prefix;
                    label = accountPart;
                } else {
                    issuer = queryIssuer.trim();
                    label = prefix.equals(issuer) ? accountPart : decodedLabel;
                }
            } else if (queryIssuer != null) {
                issuer = queryIssuer.trim();
            }

            return new OtpAuthUri(type, issuer, label, secret, algorithm, digits, period, counter, params);
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
    }

    private static Map<String, String> parseQuery(String query) {
        Map<String, String> params = new LinkedHashMap<>();
        if (query.isEmpty()) {
            return params;
        }
        String[] pairs = query.split("&", -1);
        for (String pair : pairs) {
            if (pair.isEmpty()) {
                continue;
            }
            int eq = pair.indexOf('=');
            if (eq == 0) {
                continue;
            }
            String key = percentDecode(eq < 0 ? pair : pair.substring(0, eq)).toLowerCase(Locale.ROOT);
            String value = eq < 0 ? "" : percentDecode(pair.substring(eq + 1));
            if ("secret".equals(key) && params.containsKey("secret")) {
                throw TransferLimits.invalid();
            }
            params.putIfAbsent(key, value);
        }
        return params;
    }

    private static Integer parseInteger(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        try {
            return Integer.parseInt(raw.trim());
        } catch (NumberFormatException e) {
            throw TransferLimits.invalid();
        }
    }

    private static Long parseLong(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException e) {
            throw TransferLimits.invalid();
        }
    }

    private static String percentDecode(String input) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(input.length());
        for (int i = 0; i < input.length(); i++) {
            char ch = input.charAt(i);
            if (ch == '%') {
                if (i + 2 >= input.length()) {
                    throw TransferLimits.invalid();
                }
                int hi = hexDigit(input.charAt(i + 1));
                int lo = hexDigit(input.charAt(i + 2));
                if (hi < 0 || lo < 0) {
                    throw TransferLimits.invalid();
                }
                out.write((hi << 4) | lo);
                i += 2;
            } else if (ch < 0x80) {
                out.write(ch);
            } else {
                int codePoint = input.codePointAt(i);
                byte[] utf8 = new String(Character.toChars(codePoint)).getBytes(StandardCharsets.UTF_8);
                out.write(utf8, 0, utf8.length);
                i += Character.charCount(codePoint) - 1;
            }
        }
        byte[] bytes = out.toByteArray();
        try {
            return StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes))
                    .toString();
        } catch (CharacterCodingException e) {
            throw TransferLimits.invalid();
        }
    }

    private static int hexDigit(char ch) {
        if (ch >= '0' && ch <= '9') {
            return ch - '0';
        }
        if (ch >= 'a' && ch <= 'f') {
            return ch - 'a' + 10;
        }
        if (ch >= 'A' && ch <= 'F') {
            return ch - 'A' + 10;
        }
        return -1;
    }
}
