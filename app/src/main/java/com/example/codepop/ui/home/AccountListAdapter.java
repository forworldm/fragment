package com.example.codepop.ui.home;

import android.annotation.SuppressLint;
import android.content.Context;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.DiffUtil;
import androidx.recyclerview.widget.ListAdapter;
import androidx.recyclerview.widget.RecyclerView;

import com.example.codepop.R;
import com.example.codepop.databinding.ItemAccountBinding;
import com.google.android.material.color.MaterialColors;

public final class AccountListAdapter extends ListAdapter<AccountRowUiState, AccountListAdapter.ViewHolder> {
    public interface Listener {
        AccountRowUiState currentRow(AccountRowUiState row);

        void onCopy(AccountRowUiState row);

        void onEdit(AccountRowUiState row);

        void onCodeError(AccountRowUiState row);

        void onFixSecret(AccountRowUiState row);

        void onStartDrag(RecyclerView.ViewHolder holder);
    }

    private static final DiffUtil.ItemCallback<AccountRowUiState> DIFF =
            new DiffUtil.ItemCallback<AccountRowUiState>() {
                @Override
                public boolean areItemsTheSame(@NonNull AccountRowUiState oldItem,
                                               @NonNull AccountRowUiState newItem) {
                    return oldItem.getId().equals(newItem.getId());
                }

                @Override
                public boolean areContentsTheSame(@NonNull AccountRowUiState oldItem,
                                                  @NonNull AccountRowUiState newItem) {
                    return oldItem.sameContent(newItem);
                }
            };

    private final Listener listener;

    public AccountListAdapter(Listener listener) {
        super(DIFF);
        this.listener = listener;
    }

    void refresh(ViewHolder holder, AccountRowUiState row) {
        holder.refresh(listener.currentRow(row), listener);
    }

    @NonNull
    @Override
    public ViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemAccountBinding binding = ItemAccountBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new ViewHolder(binding);
    }

    @Override
    public void onBindViewHolder(@NonNull ViewHolder holder, int position) {
        holder.bind(listener.currentRow(getItem(position)), listener);
    }

    static final class ViewHolder extends RecyclerView.ViewHolder {
        private final ItemAccountBinding binding;
        private AccountRowUiState boundRow;

        ViewHolder(ItemAccountBinding binding) {
            super(binding.getRoot());
            this.binding = binding;
        }

        void refresh(AccountRowUiState row, Listener listener) {
            if (boundRow != null && boundRow.sameContent(row)) {
                return;
            }
            if (boundRow != null && boundRow.onlyTimingChanged(row)) {
                bindTiming(row);
                boundRow = row;
            } else {
                bind(row, listener);
            }
        }

        @SuppressLint("ClickableViewAccessibility")
        void bind(AccountRowUiState row, Listener listener) {
            boundRow = row;
            Context context = binding.getRoot().getContext();
            int padTop = dp(context, row.compactMode ? 8 : 12);
            int padBottom = dp(context, row.compactMode ? 6 : 10);
            binding.cardContent.setPadding(
                    dp(context, 16), padTop, dp(context, 12), padBottom);

            binding.titleText.setText(row.title);
            binding.pinIcon.setVisibility(row.account.isPinned() ? View.VISIBLE : View.GONE);

            if (row.subtitle.isEmpty()) {
                binding.subtitleText.setVisibility(View.GONE);
            } else {
                binding.subtitleText.setVisibility(View.VISIBLE);
                binding.subtitleText.setText(row.subtitle);
            }

            if (row.badges.isEmpty()) {
                binding.badgesText.setVisibility(View.GONE);
            } else {
                binding.badgesText.setVisibility(View.VISIBLE);
                binding.badgesText.setText(row.badges);
            }

            if (row.errorMessage != null) {
                int errorColor = MaterialColors.getColor(binding.getRoot(), androidx.appcompat.R.attr.colorError);
                binding.codeText.setText(row.errorMessage);
                binding.codeText.setTextSize(14f);
                binding.codeText.setLetterSpacing(0f);
                binding.codeText.setTextColor(errorColor);
                binding.fixSecretButton.setVisibility(row.canFixSecret && !row.reorderMode ? View.VISIBLE : View.GONE);
                binding.countdownText.setVisibility(View.INVISIBLE);
                binding.progressBar.setVisibility(View.INVISIBLE);
            } else {
                binding.codeText.setText(row.displayCode);
                binding.codeText.setTextSize(row.compactMode ? 20f : 24f);
                binding.codeText.setLetterSpacing(0.06f);
                binding.fixSecretButton.setVisibility(View.GONE);
                binding.countdownText.setVisibility(row.rawCode != null ? View.VISIBLE : View.INVISIBLE);
                binding.progressBar.setVisibility(row.rawCode != null ? View.VISIBLE : View.INVISIBLE);
                bindTiming(row);
            }

            binding.editButton.setVisibility(row.reorderMode ? View.GONE : View.VISIBLE);
            binding.dragHandle.setVisibility(row.reorderMode ? View.VISIBLE : View.GONE);
            binding.dragHandle.setOnTouchListener((v, event) -> {
                if (row.reorderMode && event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    listener.onStartDrag(this);
                    return true;
                }
                return false;
            });

            binding.card.setOnClickListener(v -> {
                AccountRowUiState current = listener.currentRow(row);
                if (!current.reorderMode && current.rawCode != null) {
                    listener.onCopy(current);
                } else if (!current.reorderMode && current.errorMessage != null) {
                    listener.onCodeError(current);
                }
            });
            binding.editButton.setOnClickListener(v -> listener.onEdit(row));
            binding.fixSecretButton.setOnClickListener(v -> listener.onFixSecret(row));
        }

        void bindTiming(AccountRowUiState row) {
            if (row.errorMessage != null || row.rawCode == null) {
                return;
            }
            Context context = binding.getRoot().getContext();
            int accentColor = row.expiringSoon
                    ? ContextCompat.getColor(context, R.color.cp_warning)
                    : MaterialColors.getColor(binding.getRoot(), androidx.appcompat.R.attr.colorPrimary);
            binding.codeText.setTextColor(accentColor);
            binding.progressBar.setIndicatorColor(accentColor);
            binding.countdownText.setText(context.getString(R.string.home_countdown_seconds, row.remainingSeconds));
            binding.countdownText.setTextColor(row.expiringSoon
                    ? accentColor
                    : MaterialColors.getColor(binding.getRoot(), com.google.android.material.R.attr.colorOnSurfaceVariant));
            binding.progressBar.setProgress(row.progressPermille);
        }

        private static int dp(Context context, int value) {
            return Math.round(value * context.getResources().getDisplayMetrics().density);
        }
    }
}
