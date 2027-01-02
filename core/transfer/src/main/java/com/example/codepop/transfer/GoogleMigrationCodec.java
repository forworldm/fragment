package com.example.codepop.transfer;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Encodes/decodes exactly one URI; all batch and account decisions belong to callers. */
public final class GoogleMigrationCodec {
    public GoogleMigrationPayload decode(InputStream input) throws IOException {
        byte[] bytes = TransferLimits.read(input);

        try {
            return decode(bytes);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    public GoogleMigrationPayload decode(byte[] uri) {
        TransferLimits.input(uri);

        try {
            return decode(StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(uri))
                    .toString());
        } catch (CharacterCodingException e) {
            throw TransferLimits.invalid();
        }
    }

    public GoogleMigrationPayload decode(String uri) {
        // A valid URI here is ASCII. Bound it before allocating decoding buffers.
        if (uri.length() > TransferLimits.MAX_INPUT_BYTES) {
            throw TransferLimits.exceeded();
        }

        byte[] bytes = UriData.decode(uri);

        try {
            return payload(bytes);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    public String encode(GoogleMigrationPayload payload) {
        try (ProtoWire.Writer writer = new ProtoWire.Writer()) {
            for (GoogleOtpParameters entry : payload.getEntries()) {
                byte[] encoded = entry(entry);

                try {
                    writer.bytes(1, encoded);
                } finally {
                    Arrays.fill(encoded, (byte) 0);
                }
            }

            writer.scalar(2, payload.getVersion());
            writer.scalar(3, payload.getBatchSize());
            writer.scalar(4, payload.getBatchIndex());
            writer.scalar(5, payload.getBatchId());

            byte[] bytes = writer.toByteArray();

            try {
                String uri = UriData.encode(bytes);
                if (uri.length() > TransferLimits.MAX_INPUT_BYTES) {
                    throw TransferLimits.exceeded();
                }

                return uri;
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }
    }

    private static GoogleMigrationPayload payload(byte[] bytes) {
        ProtoWire.Reader reader = new ProtoWire.Reader(bytes);
        Set<Integer> seen = new HashSet<>();
        List<GoogleOtpParameters> entries = new ArrayList<>();
        int version = 0, size = 0, index = 0, id = 0;

        try {
            while (reader.next()) {
                if (reader.number != 1 && !seen.add(reader.number)) {
                    throw TransferLimits.invalid();
                }

                switch (reader.number) {
                    case 1:
                        if (entries.size() == TransferLimits.MAX_ACCOUNTS) {
                            throw TransferLimits.exceeded();
                        }
                        byte[] entry = reader.bytes();

                        try {
                            entries.add(entry(entry));
                        } finally {
                            Arrays.fill(entry, (byte) 0);
                        }
                        break;
                    case 2:
                        version = int32(reader);
                        break;
                    case 3:
                        size = int32(reader);
                        break;
                    case 4:
                        index = int32(reader);
                        break;
                    case 5:
                        id = int32(reader);
                        break;
                    default:
                        throw new TransferException(TransferException.Reason.UNSUPPORTED_FIELD);
                }
            }

            return new GoogleMigrationPayload(entries, version, size, index, id);
        } finally {
            entries.forEach(GoogleOtpParameters::close);
        }
    }

    private static GoogleOtpParameters entry(byte[] bytes) {
        ProtoWire.Reader reader = new ProtoWire.Reader(bytes);
        Set<Integer> seen = new HashSet<>();
        byte[] secret = new byte[0];
        String name = "", issuer = "";
        int algorithm = 0, digits = 0, type = 0;
        long counter = 0;

        try {
            while (reader.next()) {
                if (!seen.add(reader.number)) {
                    throw TransferLimits.invalid();
                }

                switch (reader.number) {
                    case 1:
                        secret = reader.bytes();
                        break;
                    case 2:
                        name = reader.text();
                        break;
                    case 3:
                        issuer = reader.text();
                        break;
                    case 4:
                        algorithm = int32(reader);
                        break;
                    case 5:
                        digits = int32(reader);
                        break;
                    case 6:
                        type = int32(reader);
                        break;
                    case 7:
                        counter = reader.scalar();
                        break;
                    default:
                        throw new TransferException(TransferException.Reason.UNSUPPORTED_FIELD);
                }
            }

            return new GoogleOtpParameters(secret, name, issuer, algorithm, digits, type, counter);
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
    }

    private static byte[] entry(GoogleOtpParameters entry) {
        try (ProtoWire.Writer writer = new ProtoWire.Writer()) {
            byte[] secret = entry.copySecret();

            try {
                writer.bytes(1, secret);
            } finally {
                Arrays.fill(secret, (byte) 0);
            }

            writer.text(2, entry.getName());
            writer.text(3, entry.getIssuer());
            writer.scalar(4, entry.getAlgorithm());
            writer.scalar(5, entry.getDigits());
            writer.scalar(6, entry.getType());
            writer.scalar(7, entry.getCounter());
            return writer.toByteArray();
        }
    }

    private static int int32(ProtoWire.Reader reader) {
        long value = reader.scalar();
        if (value < Integer.MIN_VALUE || value > Integer.MAX_VALUE) {
            throw TransferLimits.invalid();
        }

        return (int) value;
    }
}
