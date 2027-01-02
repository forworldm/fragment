package com.example.codepop.transfer;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.ProviderException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Arrays;

import javax.crypto.BadPaddingException;
import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/** Portable password-encrypted CPBK v1, independent of Android Keystore. */
public final class BackupCodec {
    private static final int MAGIC = 0x4350424b;
    private static final int HEADER_SIZE = 42;
    private static final int KDF_PBKDF2_SHA512 = 1;
    private static final int ITERATIONS = 220_000;
    private static final int MAX_ITERATIONS = 440_000;

    public byte[] encode(TransferArchive archive, char[] password, Instant exportedAt) {
        password(password);

        byte[] plain = BackupPayload.encode(archive, exportedAt);
        byte[] salt = new byte[16], iv = new byte[12], key = null;

        try {
            if (plain.length > TransferLimits.MAX_INPUT_BYTES - HEADER_SIZE - 16) {
                throw TransferLimits.exceeded();
            }

            SecureRandom random = new SecureRandom();
            random.nextBytes(salt);
            random.nextBytes(iv);

            byte[] header = ByteBuffer.allocate(HEADER_SIZE)
                    .putInt(MAGIC)
                    .putShort((short) 1)
                    .put((byte) KDF_PBKDF2_SHA512)
                    .putInt(ITERATIONS)
                    .put(salt)
                    .put((byte) 1)
                    .putShort((short) 1)
                    .put(iv)
                    .array();

            key = derive(password, salt, ITERATIONS);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(header);

            byte[] output = new byte[HEADER_SIZE + plain.length + 16];
            System.arraycopy(header, 0, output, 0, HEADER_SIZE);
            cipher.doFinal(plain, 0, plain.length, output, HEADER_SIZE);
            return output;
        } catch (GeneralSecurityException | ProviderException e) {
            throw new TransferException(TransferException.Reason.CRYPTO_UNAVAILABLE);
        } finally {
            Arrays.fill(plain, (byte) 0);
            if (key != null) {
                Arrays.fill(key, (byte) 0);
            }
        }
    }

    public BackupDocument decode(InputStream input, char[] password) throws IOException {
        byte[] bytes = TransferLimits.read(input);

        try {
            return decode(bytes, password);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    public BackupDocument decode(byte[] bytes, char[] password) {
        password(password);
        TransferLimits.input(bytes);
        if (bytes.length < HEADER_SIZE + 16) {
            throw TransferLimits.invalid();
        }

        ByteBuffer header = ByteBuffer.wrap(bytes, 0, HEADER_SIZE);
        if (header.getInt() != MAGIC) {
            throw TransferLimits.invalid();
        }

        int version = header.getShort() & 0xffff, kdf = header.get() & 0xff;
        if (version != 1 || kdf != KDF_PBKDF2_SHA512) {
            throw new TransferException(TransferException.Reason.UNSUPPORTED_VERSION);
        }

        int iterations = header.getInt();
        if (iterations < ITERATIONS || iterations > MAX_ITERATIONS) {
            throw TransferLimits.invalid();
        }

        byte[] salt = new byte[16];
        header.get(salt);
        if (header.get() != 1 || header.getShort() != 1) {
            throw new TransferException(TransferException.Reason.UNSUPPORTED_VERSION);
        }

        byte[] iv = new byte[12];
        header.get(iv);

        byte[] key = null, plain = null;

        try {
            key = derive(password, salt, iterations);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            cipher.updateAAD(bytes, 0, HEADER_SIZE);
            plain = cipher.doFinal(bytes, HEADER_SIZE, bytes.length - HEADER_SIZE);
            return BackupPayload.decode(plain);
        } catch (BadPaddingException e) {
            throw new TransferException(TransferException.Reason.AUTHENTICATION_FAILED);
        } catch (GeneralSecurityException | ProviderException e) {
            throw new TransferException(TransferException.Reason.CRYPTO_UNAVAILABLE);
        } finally {
            if (key != null) {
                Arrays.fill(key, (byte) 0);
            }
            if (plain != null) {
                Arrays.fill(plain, (byte) 0);
            }
        }
    }

    private static byte[] derive(char[] password, byte[] salt, int iterations) throws GeneralSecurityException {
        PBEKeySpec spec = new PBEKeySpec(password, salt, iterations, 256);

        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA512").generateSecret(spec).getEncoded();
        } finally {
            spec.clearPassword();
        }
    }

    private static void password(char[] password) {
        if (password == null || password.length == 0 || password.length > 1024) {
            throw new IllegalArgumentException("A password of 1 to 1024 characters is required");
        }
        for (int i = 0; i < password.length; i++) {
            if (Character.isHighSurrogate(password[i])) {
                if (++i == password.length || !Character.isLowSurrogate(password[i])) {
                    throw new IllegalArgumentException("Invalid password Unicode");
                }
            } else if (Character.isLowSurrogate(password[i])) {
                throw new IllegalArgumentException("Invalid password Unicode");
            }
        }
    }
}
