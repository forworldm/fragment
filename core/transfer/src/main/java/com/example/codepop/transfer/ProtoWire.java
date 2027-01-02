package com.example.codepop.transfer;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** Bounded protobuf wire subset: varint, fixed32/64 and length-delimited fields. */
final class ProtoWire {
    private ProtoWire() {
    }

    static final class Reader {
        private final byte[] data;
        private int offset;
        int number;
        int type;
        long value;
        private int start;
        private int length;

        Reader(byte[] data) {
            this.data = data;
        }

        boolean next() {
            if (offset == data.length) {
                return false;
            }

            long tag = varint();
            if (tag <= 0 || tag > 0xffff_ffffL || tag >>> 3 == 0) {
                throw TransferLimits.invalid();
            }

            number = (int) (tag >>> 3);
            type = (int) (tag & 7);

            switch (type) {
                case 0:
                    value = varint();
                    break;
                case 1:
                    advance(8);
                    break;
                case 2:
                    long size = varint();
                    if (size < 0 || size > data.length - offset) {
                        throw TransferLimits.invalid();
                    }

                    start = offset;
                    length = (int) size;
                    advance(length);
                    break;
                case 5:
                    advance(4);
                    break;
                default:
                    throw TransferLimits.invalid();
            }

            return true;
        }

        long scalar() {
            if (type != 0) {
                throw TransferLimits.invalid();
            }

            return value;
        }

        byte[] bytes() {
            if (type != 2) {
                throw TransferLimits.invalid();
            }

            return Arrays.copyOfRange(data, start, start + length);
        }

        String text() {
            if (type != 2 || length > TransferLimits.MAX_TEXT_BYTES) {
                throw TransferLimits.invalid();
            }
            try {
                return StandardCharsets.UTF_8.newDecoder()
                        .onMalformedInput(CodingErrorAction.REPORT)
                        .onUnmappableCharacter(CodingErrorAction.REPORT)
                        .decode(ByteBuffer.wrap(data, start, length))
                        .toString();
            } catch (CharacterCodingException e) {
                throw TransferLimits.invalid();
            }
        }

        private void advance(int length) {
            if (length > data.length - offset) {
                throw TransferLimits.invalid();
            }
            offset += length;
        }

        private long varint() {
            long value = 0;
            for (int i = 0; i < 10; i++) {
                if (offset == data.length) {
                    throw TransferLimits.invalid();
                }

                int next = data[offset++] & 0xff;
                if (i == 9 && next > 1) {
                    throw TransferLimits.invalid();
                }

                value |= (long) (next & 0x7f) << (7 * i);
                if ((next & 0x80) == 0) {
                    return value;
                }
            }
            throw TransferLimits.invalid();
        }
    }

    static final class Writer implements AutoCloseable {
        private final TransferLimits.WipingBuffer buffer = new TransferLimits.WipingBuffer();

        void scalar(int field, long value) {
            varint((long) field << 3);
            varint(value);
        }

        void bytes(int field, byte[] bytes) {
            varint(((long) field << 3) | 2);
            varint(bytes.length);
            buffer.write(bytes, 0, bytes.length);
        }

        void text(int field, String text) {
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);

            try {
                if (bytes.length > TransferLimits.MAX_TEXT_BYTES) {
                    throw TransferLimits.exceeded();
                }
                bytes(field, bytes);
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }

        private void varint(long value) {
            while ((value & ~0x7fL) != 0) {
                buffer.write((int) (value & 0x7f) | 0x80);
                value >>>= 7;
            }

            buffer.write((int) value);
        }

        byte[] toByteArray() {
            return buffer.toByteArray();
        }

        @Override
        public void close() {
            buffer.close();
        }
    }
}
