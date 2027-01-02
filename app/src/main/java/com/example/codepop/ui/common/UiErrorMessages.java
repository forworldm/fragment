package com.example.codepop.ui.common;

import android.content.Context;

import com.example.codepop.R;
import com.example.codepop.storage.StorageException;
import com.example.codepop.storage.secrets.SecretAccessException;
import com.example.codepop.transfer.TransferException;

/** Maps structured domain/storage/transfer errors to safe localized messages. */
public final class UiErrorMessages {
    private UiErrorMessages() {
    }

    public static String forSecret(Context context, SecretAccessException.Reason reason) {
        switch (reason) {
            case MISSING_SECRET:
                return context.getString(R.string.error_secret_missing);
            case INVALID_CIPHERTEXT:
                return context.getString(R.string.error_secret_corrupt);
            case KEY_UNAVAILABLE:
                return context.getString(R.string.error_secret_key_unavailable);
            case ACCOUNT_NOT_FOUND:
                return context.getString(R.string.error_secret_account_missing);
            default:
                return context.getString(R.string.home_code_unavailable);
        }
    }

    public static String forStorage(Context context, StorageException exception) {
        switch (exception.getReason()) {
            case DUPLICATE_NAME:
                return context.getString(R.string.error_storage_duplicate_name);
            case DUPLICATE_ID:
                return context.getString(R.string.error_storage_duplicate_id);
            case NOT_FOUND:
                return context.getString(R.string.error_storage_not_found);
            case INVALID_REFERENCE:
                return context.getString(R.string.error_storage_invalid_ref);
            case DATABASE_BUSY:
                return context.getString(R.string.error_storage_busy);
            case STORAGE_FULL:
                return context.getString(R.string.error_storage_full);
            case CORRUPT_DATABASE:
                return context.getString(R.string.error_storage_corrupt);
            case INVALID_DATA:
                return context.getString(R.string.error_storage_invalid_data);
            case UNSUPPORTED_SCHEMA:
                return context.getString(R.string.error_storage_schema);
            case TRANSACTION_ABORTED:
            case DATABASE_ERROR:
            default:
                return context.getString(R.string.error_storage_generic);
        }
    }

    public static String forTransfer(Context context, TransferException exception) {
        int position = exception.getPosition();
        switch (exception.getReason()) {
            case UNSUPPORTED_FIELD:
                return position >= 0
                        ? context.getString(R.string.error_transfer_unsupported_field_at, position)
                        : context.getString(R.string.error_transfer_unsupported_field);
            case UNSUPPORTED_VERSION:
                return context.getString(R.string.error_transfer_unsupported_version);
            case AUTHENTICATION_FAILED:
                return context.getString(R.string.error_transfer_auth_failed);
            case LIMIT_EXCEEDED:
                return context.getString(R.string.error_transfer_limit_exceeded);
            case INVALID_FORMAT:
                return position >= 0
                        ? context.getString(R.string.error_transfer_invalid_format_at, position)
                        : context.getString(R.string.error_transfer_invalid_format);
            case CRYPTO_UNAVAILABLE:
                return context.getString(R.string.error_transfer_crypto_unavailable);
            default:
                return position >= 0
                        ? context.getString(R.string.error_transfer_invalid_format_at, position)
                        : context.getString(R.string.error_transfer_invalid_format);
        }
    }
}
