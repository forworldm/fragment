package com.example.codepop.application;

import com.example.codepop.application.account.OtpAuthAccountDraft;
import com.example.codepop.application.transfer.QrExportSnapshot;
import com.example.codepop.application.transfer.QrScanSession;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.transfer.GoogleMigrationCodec;
import com.example.codepop.transfer.GoogleMigrationPayload;
import com.example.codepop.transfer.GoogleOtpParameters;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;

import static org.junit.Assert.*;

public class QrWorkflowTest {
    @Test
    public void platformDefaultsBelongToEditableAccountAdapter() {
        try (OtpAuthAccountDraft draft = OtpAuthAccountDraft.decode(
                "otpauth://totp/服务:😀账户?secret=MY&image=https%3A%2F%2Fexample.com")) {
            assertEquals("服务", draft.issuer);
            assertEquals("😀账户", draft.label);
            assertEquals(OtpAlgorithm.SHA1, draft.parameters.getAlgorithm());
            assertEquals(6, draft.parameters.getDigits());
            assertEquals(30, draft.parameters.getPeriodSeconds());
            assertTrue(draft.usedDefaults);
            assertArrayEquals(new byte[] {102}, draft.copySecret());
        }
    }

    @Test
    public void adapterPreservesCustomFieldsAndExplainsUnsupportedParameters() {
        try (OtpAuthAccountDraft draft = OtpAuthAccountDraft.decode(
                "otpauth://totp/Work:alice?secret=MY&algorithm=SHA-256&digits=7&period=45")) {
            assertEquals(OtpAlgorithm.SHA256, draft.parameters.getAlgorithm());
            assertEquals(7, draft.parameters.getDigits());
            assertEquals(45, draft.parameters.getPeriodSeconds());
            assertFalse(draft.usedDefaults);
        }
        OtpAuthAccountDraft.Unsupported failure = assertThrows(OtpAuthAccountDraft.Unsupported.class,
                () -> OtpAuthAccountDraft.decode("otpauth://hotp/alice?secret=MY&counter=3"));
        assertEquals(OtpAuthAccountDraft.Problem.TYPE, failure.problem);
        failure = assertThrows(OtpAuthAccountDraft.Unsupported.class,
                () -> OtpAuthAccountDraft.decode("otpauth://totp/alice?secret=MY&digits=5"));
        assertEquals(OtpAuthAccountDraft.Problem.DIGITS, failure.problem);
        assertEquals("5", failure.value);
    }

    @Test
    public void closedDraftCannotReturnSecret() {
        OtpAuthAccountDraft draft = OtpAuthAccountDraft.decode("otpauth://totp/alice?secret=MY");
        draft.close();
        assertThrows(IllegalStateException.class, draft::copySecret);
    }

    @Test
    public void snapshotKeepsStablePagesAndFileWithoutExposingItsBuffer() {
        try (QrExportSnapshot snapshot = QrExportSnapshot.migration(Arrays.asList("first😀", "second"))) {
            assertEquals(2, snapshot.pageCount());
            assertEquals("first😀", snapshot.page(0));
            assertEquals("second", snapshot.page(1));
            byte[] bytes = snapshot.copyFile();
            Arrays.fill(bytes, (byte) 0);
            assertEquals("first😀\nsecond", new String(snapshot.copyFile(), StandardCharsets.UTF_8));
        }
        byte[] source = "[]".getBytes(StandardCharsets.UTF_8);
        QrExportSnapshot json = QrExportSnapshot.json(source);
        source[0] = 'X';
        assertEquals("[]", json.page(0));
        json.close();
        assertThrows(IllegalStateException.class, json::copyFile);
    }

    @Test
    public void scannerRetainsOrderRejectsWrongFormatAndAllowsRemovingMistakes() {
        QrScanSession session = new QrScanSession();
        String first = "otpauth://totp/first?secret=MY";
        String second = "otpauth://totp/second?secret=MY";
        assertEquals(QrScanSession.Result.INVALID, session.add("https://example.com", QrScanSession.Format.OTPAUTH));
        assertEquals(QrScanSession.Result.ADDED, session.add(first, QrScanSession.Format.OTPAUTH));
        assertEquals(QrScanSession.Result.DUPLICATE, session.add(first, QrScanSession.Format.OTPAUTH));
        assertEquals(QrScanSession.Result.ADDED, session.add(second, QrScanSession.Format.OTPAUTH));
        assertEquals(Arrays.asList(first, second), session.documents());
        session.remove(first);
        assertEquals(Collections.singletonList(second), session.documents());
        session.documents().clear();
        assertEquals(1, session.size());
        session.clear();
        assertEquals(0, session.size());
    }

    @Test
    public void scannerAcceptsGoogleBatchWithoutInterpretingItsAccountPolicy() {
        try (GoogleOtpParameters entry = new GoogleOtpParameters(new byte[] {102}, "alice", "Work", 0, 0, 0, 0);
             GoogleMigrationPayload payload = new GoogleMigrationPayload(Collections.singletonList(entry), 1, 3, 0, 42)) {
            QrScanSession session = new QrScanSession();
            assertEquals(QrScanSession.Result.ADDED, session.add(
                    new GoogleMigrationCodec().encode(payload), QrScanSession.Format.GOOGLE));
            assertEquals(1, session.size());
        }
    }

    @Test
    public void scannerBoundsCollectedTextBeforeDecoding() {
        QrScanSession session = new QrScanSession();
        char[] chars = new char[256 * 1024 + 1];
        Arrays.fill(chars, 'A');
        assertEquals(QrScanSession.Result.FULL, session.add(new String(chars), QrScanSession.Format.JSON));
        assertEquals(0, session.size());
    }
}
