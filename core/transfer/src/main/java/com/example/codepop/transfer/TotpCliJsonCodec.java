package com.example.codepop.transfer;

import com.example.codepop.totp.Base32;
import com.google.gson.Strictness;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import com.google.gson.stream.JsonWriter;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Strict format codec; does not interpret algorithm names or supply account parameters. */
public final class TotpCliJsonCodec {
    private static final char[] BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".toCharArray();

    public TotpCliDocument decode(InputStream input) throws IOException {
        byte[] bytes = TransferLimits.read(input);

        try {
            return decode(bytes);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    public TotpCliDocument decode(byte[] bytes) {
        TransferLimits.input(bytes);
        List<TotpCliEntry> entries = new ArrayList<>();

        try (JsonReader reader = new JsonReader(new InputStreamReader(new ByteArrayInputStream(bytes),
                     StandardCharsets.UTF_8.newDecoder()
                             .onMalformedInput(CodingErrorAction.REPORT)
                             .onUnmappableCharacter(CodingErrorAction.REPORT)))) {
            reader.setStrictness(Strictness.STRICT);

            reader.beginArray();

            while (reader.hasNext()) {
                if (entries.size() == TransferLimits.MAX_ACCOUNTS) {
                    throw TransferLimits.exceeded();
                }
                entries.add(entry(reader));
            }

            reader.endArray();

            if (reader.peek() != JsonToken.END_DOCUMENT) {
                throw TransferLimits.invalid();
            }

            return new TotpCliDocument(entries);
        } catch (TransferException e) {
            if (e.getPosition() >= 0) {
                throw e;
            }
            throw new TransferException(e.getReason(), entries.size() + 1);
        } catch (IOException | IllegalArgumentException | IllegalStateException e) {
            // Third-party parser exceptions can include secret source text.
            throw new TransferException(TransferException.Reason.INVALID_FORMAT, entries.size() + 1);
        } finally {
            entries.forEach(TotpCliEntry::close);
        }
    }

    private static TotpCliEntry entry(JsonReader reader) throws IOException {
        reader.beginObject();
        Set<String> seen = new HashSet<>();
        String name = null, encoded = null, issuer = null, algorithm = null;
        Long digits = null, period = null;

        while (reader.hasNext()) {
            String field = reader.nextName();
            if (!seen.add(field)) {
                throw TransferLimits.invalid();
            }

            switch (field) {
                case "name":
                    name = text(reader);
                    break;
                case "secret":
                    encoded = text(reader);
                    break;
                case "issuer":
                    issuer = nullableText(reader);
                    break;
                case "algorithm":
                    algorithm = nullableText(reader);
                    break;
                case "digits":
                    digits = nullableInteger(reader);
                    break;
                case "period_sec":
                    period = nullableInteger(reader);
                    break;
                default:
                    throw new TransferException(TransferException.Reason.UNSUPPORTED_FIELD);
            }
        }

        reader.endObject();

        if (name == null || encoded == null) {
            throw TransferLimits.invalid();
        }
        if (encoded.length() > (TransferLimits.MAX_SECRET_BYTES + 4) / 5 * 8) {
            throw TransferLimits.exceeded();
        }

        byte[] secret = encoded.isEmpty() ? new byte[0] : Base32.decode(encoded);

        try {
            return new TotpCliEntry(name, secret, issuer, algorithm, digits, period);
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
    }

    public byte[] encode(TotpCliDocument document) {
        try (TransferLimits.WipingBuffer output = new TransferLimits.WipingBuffer();
                JsonWriter writer = new JsonWriter(new OutputStreamWriter(output, StandardCharsets.UTF_8))) {
            writer.beginArray();
            for (TotpCliEntry entry : document.getEntries()) {
                writer.beginObject().name("name").value(entry.getName());

                byte[] secret = entry.copySecret();

                try {
                    writer.name("secret").value(base32(secret));
                } finally {
                    Arrays.fill(secret, (byte) 0);
                }

                if (entry.getIssuer() != null) {
                    writer.name("issuer").value(entry.getIssuer());
                }
                if (entry.getAlgorithm() != null) {
                    writer.name("algorithm").value(entry.getAlgorithm());
                }
                if (entry.getDigits() != null) {
                    writer.name("digits").value(entry.getDigits());
                }
                if (entry.getPeriodSeconds() != null) {
                    writer.name("period_sec").value(entry.getPeriodSeconds());
                }
                writer.endObject();
            }

            writer.endArray();
            writer.flush();
            return output.toByteArray();
        } catch (IOException e) {
            throw TransferLimits.invalid();
        }
    }

    private static String base32(byte[] bytes) {
        StringBuilder text = new StringBuilder((bytes.length * 8 + 4) / 5);
        int value = 0, bits = 0;

        for (byte next : bytes) {
            value = (value << 8) | (next & 255);
            bits += 8;
            while (bits >= 5) {
                bits -= 5;
                text.append(BASE32[(value >>> bits) & 31]);
            }
        }

        if (bits > 0) {
            text.append(BASE32[(value << (5 - bits)) & 31]);
        }

        return text.toString();
    }

    private static String text(JsonReader reader) throws IOException {
        if (reader.peek() != JsonToken.STRING) {
            throw TransferLimits.invalid();
        }

        String value = reader.nextString();
        TransferLimits.text(value);
        return value;
    }

    private static String nullableText(JsonReader reader) throws IOException {
        if (reader.peek() == JsonToken.NULL) {
            reader.nextNull();
            return null;
        }

        return text(reader);
    }

    private static Long nullableInteger(JsonReader reader) throws IOException {
        if (reader.peek() == JsonToken.NULL) {
            reader.nextNull();
            return null;
        }
        if (reader.peek() != JsonToken.NUMBER) {
            throw TransferLimits.invalid();
        }

        return Long.parseLong(reader.nextString());
    }
}
