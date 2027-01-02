package com.example.codepop.ui.transfer;

import android.content.Intent;
import android.os.Bundle;

import androidx.annotation.Nullable;

import com.example.codepop.R;
import com.example.codepop.databinding.ActivityTransferBinding;
import com.example.codepop.ui.common.SecureActivity;

/** Hub entry screen for user-confirmed import and export workflows. */
public final class TransferActivity extends SecureActivity {
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ActivityTransferBinding binding = ActivityTransferBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        setSupportActionBar(binding.toolbar);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(R.string.transfer_title);
        }
        binding.toolbar.setNavigationOnClickListener(v -> finish());
        applyBottomInsetPadding(binding.transferScrollView, false);

        binding.importCard.setOnClickListener(v ->
                startActivity(new Intent(this, ImportActivity.class)));
        binding.exportCard.setOnClickListener(v ->
                startActivity(new Intent(this, ExportActivity.class)));
    }
}
