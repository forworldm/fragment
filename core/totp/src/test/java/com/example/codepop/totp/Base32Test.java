package com.example.codepop.totp;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class Base32Test {
    @Test
    public void encodesUnpaddedRfc4648Vectors() {
        String[][] vectors = {{"", ""}, {"f", "MY"}, {"fo", "MZXQ"}, {"foo", "MZXW6"},
                {"foob", "MZXW6YQ"}, {"fooba", "MZXW6YTB"}, {"foobar", "MZXW6YTBOI"}};
        for (String[] vector : vectors) {
            assertEquals(vector[1], Base32.encode(vector[0].getBytes(StandardCharsets.US_ASCII)));
        }
        assertThrows(NullPointerException.class, () -> Base32.encode(null));
    }

    @Test
    public void encodingRoundTripsBinaryInputsAcrossBitBoundaries() {
        java.util.Random random = new java.util.Random(42);
        for (int length = 1; length <= 256; length++) {
            byte[] bytes = new byte[length];
            random.nextBytes(bytes);
            assertArrayEquals(bytes, Base32.decode(Base32.encode(bytes)));
        }
    }

    @Test
    public void decodesRfc4648VectorsWithAndWithoutPadding() {
        String[][] vectors = {
                {"f", "MY======"},
                {"fo", "MZXQ===="},
                {"foo", "MZXW6==="},
                {"foob", "MZXW6YQ="},
                {"fooba", "MZXW6YTB"},
                {"foobar", "MZXW6YTBOI======"}
        };
        for (String[] vector : vectors) {
            byte[] expected = vector[0].getBytes(StandardCharsets.US_ASCII);
            assertArrayEquals(expected, Base32.decode(vector[1]));
            assertArrayEquals(expected, Base32.decode(vector[1].replace("=", "")));
            assertArrayEquals(expected, Base32.decode(vector[1].toLowerCase(Locale.ROOT)));
        }
    }

    @Test
    public void supportsTheEntireAlphabetAndBinaryOutput() {
        assertArrayEquals(new byte[]{(byte) 0xff, (byte) 0xff, (byte) 0xff,
                (byte) 0xff, (byte) 0xff}, Base32.decode("77777777"));
        assertArrayEquals(new byte[]{0, 0, 0, 0, 0}, Base32.decode("AAAAAAAA"));
    }

    @Test
    public void rejectsMalformedSecretsAndNonCanonicalTrailingBits() {
        String[] invalid = {"", "=", "========", "A", "AAA", "AAAAAA",
                "M0", "M1", "M8", "M9", "M!", "ＭＹ", " MY", "MY ",
                "MY\n", "MY=", "MY=======", "M=Y=====", "MY=====A",
                "MZXW6YTB========", "MZ", "MZXR", "MZXW7", "MZXW6YR"};
        for (String encoded : invalid) {
            assertThrows(IllegalArgumentException.class, () -> Base32.decode(encoded));
        }
        assertThrows(NullPointerException.class, () -> Base32.decode(null));
    }
}
