package com.example.codepop.ui.transfer;

import android.content.Context;
import android.text.TextUtils;

import com.example.codepop.R;
import com.example.codepop.application.transfer.BatchIssue;
import com.example.codepop.application.transfer.CompatibilityIssue;
import com.example.codepop.application.transfer.ImportEntryDraft;
import com.example.codepop.totp.OtpAlgorithm;
import com.example.codepop.totp.TotpParameters;

import java.util.ArrayList;
import java.util.List;

/** Localized presentation for transfer screens. */
final class TransferUiHelpers {
    private TransferUiHelpers() {
    }

    static String accountName(Context context, String issuer, String label) {
        if (issuer.isEmpty() && label.isEmpty()) {
            return context.getString(R.string.transfer_unnamed);
        }
        if (issuer.isEmpty()) {
            return label;
        }
        return label.isEmpty() ? issuer : issuer + " · " + label;
    }

    static String batchNotes(Context context,
            List<BatchIssue> issues) {
        List<String> lines = new ArrayList<>();
        for (BatchIssue issue : issues) {
            int resource;
            switch (issue.kind) {
                case SIZE_MISMATCH:
                    resource = R.string.import_batch_size_mismatch;
                    break;
                case INVALID_INDEX:
                    resource = R.string.import_batch_invalid_index;
                    break;
                case DUPLICATE_INDEX:
                    resource = R.string.import_batch_duplicate_index;
                    break;
                default:
                    resource = R.string.import_batch_missing_parts;
                    break;
            }
            lines.add(context.getString(resource, issue.batchId, issue.actual, issue.expected));
        }
        return TextUtils.join("\n", lines);
    }

    static String compatibilityReasons(Context context,
            List<CompatibilityIssue> issues) {
        List<String> reasons = new ArrayList<>();
        for (CompatibilityIssue issue : issues) {
            int resource;
            switch (issue.kind) {
                case PERIOD:
                    resource = R.string.export_incompatible_period;
                    break;
                case INITIAL_TIME:
                    resource = R.string.export_incompatible_initial_time;
                    break;
                default:
                    resource = R.string.export_incompatible_digits;
                    break;
            }
            reasons.add(context.getString(resource, issue.value));
        }
        return TextUtils.join("、", reasons);
    }

    static String algorithmLabel(OtpAlgorithm algorithm) {
        if (algorithm == null) {
            return null;
        }
        switch (algorithm) {
            case SHA256:
                return "SHA-256";
            case SHA512:
                return "SHA-512";
            case SHA1:
            default:
                return "SHA-1";
        }
    }

    static String formatParams(Context context, TotpParameters parameters) {
        String algo = algorithmLabel(parameters.getAlgorithm());
        long t0 = parameters.getInitialTime().getEpochSecond();
        if (t0 == 0L) {
            return context.getString(R.string.account_params_summary,
                    algo, parameters.getDigits(), parameters.getPeriodSeconds());
        }
        return context.getString(R.string.account_params_summary_with_t0,
                algo, parameters.getDigits(), parameters.getPeriodSeconds(), t0);
    }

    static String formatDraftParams(Context context, ImportEntryDraft draft) {
        StringBuilder sb = new StringBuilder();
        sb.append(draft.algorithm == null ? context.getString(R.string.import_param_missing_chip)
                : algorithmLabel(draft.algorithm));
        sb.append(" · ");
        if (draft.digits == null) {
            sb.append(context.getString(R.string.import_param_missing_chip));
        } else {
            sb.append(draft.digits).append(" 位");
        }
        sb.append(" · ");
        if (draft.periodSeconds == null) {
            sb.append(context.getString(R.string.import_param_missing_chip));
        } else {
            sb.append(draft.periodSeconds).append(" 秒");
        }
        if (draft.initialTimeSeconds == null) {
            sb.append(" · 起始未指定");
        } else if (draft.initialTimeSeconds != 0L) {
            sb.append(" · 起始 ").append(draft.initialTimeSeconds).append(" 秒");
        }
        return sb.toString();
    }

    static String issueLabel(Context context, ImportEntryDraft.Issue issue) {
        switch (issue) {
            case EMPTY_SECRET:
                return context.getString(R.string.import_issue_empty_secret);
            case INVALID_SOURCE_TYPE:
                return context.getString(R.string.import_issue_source_type);
            case UNSUPPORTED_ALGORITHM:
                return context.getString(R.string.import_issue_algorithm);
            case INVALID_DIGITS:
                return context.getString(R.string.import_issue_digits);
            case INVALID_PERIOD:
                return context.getString(R.string.import_issue_period);
            case MISSING_ALGORITHM:
                return context.getString(R.string.import_issue_missing_algorithm);
            case MISSING_DIGITS:
                return context.getString(R.string.import_issue_missing_digits);
            case MISSING_PERIOD:
                return context.getString(R.string.import_issue_missing_period);
            case MISSING_T0:
                return context.getString(R.string.import_issue_missing_t0);
            case INVALID_T0:
                return context.getString(R.string.import_issue_invalid_t0);
            case BLANK_IDENTITY:
                return context.getString(R.string.import_issue_blank_identity);
            case NONE:
            default:
                return "";
        }
    }

}
