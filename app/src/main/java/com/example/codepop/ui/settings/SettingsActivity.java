package com.example.codepop.ui.settings;

import android.content.Intent;
import android.os.Bundle;

import androidx.annotation.Nullable;

import com.example.codepop.AppSettings;
import com.example.codepop.accounts.AccountQuery;
import com.example.codepop.databinding.ActivitySettingsBinding;
import com.example.codepop.ui.common.SecureActivity;
import com.example.codepop.ui.common.WindowSecurity;
import com.example.codepop.ui.transfer.TransferActivity;

public final class SettingsActivity extends SecureActivity {
    private ActivitySettingsBinding binding;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivitySettingsBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        binding.toolbar.setNavigationOnClickListener(v -> finish());
        applyBottomInsetPadding(binding.settingsScrollView, false);

        AppSettings settings = app().getSettings();
        binding.flagSecureRow.setOnClickListener(v -> binding.flagSecureSwitch.toggle());
        binding.compactModeRow.setOnClickListener(v -> binding.compactModeSwitch.toggle());
        binding.showTagsRow.setOnClickListener(v -> binding.showTagsSwitch.toggle());
        binding.transferCard.setOnClickListener(v ->
                startActivity(new Intent(this, TransferActivity.class)));

        binding.flagSecureSwitch.setChecked(settings.isFlagSecureEnabled());
        binding.flagSecureSwitch.setOnCheckedChangeListener((buttonView, isChecked) -> {
            settings.setFlagSecureEnabled(isChecked);
            WindowSecurity.apply(this, isChecked);
        });

        int clearSeconds = settings.getClipboardClearSeconds();
        if (clearSeconds == 0) {
            binding.clearOff.setChecked(true);
        } else if (clearSeconds == 60) {
            binding.clear60.setChecked(true);
        } else {
            binding.clear30.setChecked(true);
        }
        binding.clipboardClearGroup.setOnCheckedStateChangeListener((group, checkedIds) -> {
            if (binding.clearOff.isChecked()) {
                settings.setClipboardClearSeconds(0);
            } else if (binding.clear60.isChecked()) {
                settings.setClipboardClearSeconds(60);
            } else {
                settings.setClipboardClearSeconds(30);
            }
        });

        binding.compactModeSwitch.setChecked(settings.isCompactMode());
        binding.compactModeSwitch.setOnCheckedChangeListener((buttonView, isChecked) ->
                settings.setCompactMode(isChecked));

        binding.showTagsSwitch.setChecked(settings.isShowTags());
        binding.showTagsSwitch.setOnCheckedChangeListener((buttonView, isChecked) ->
                settings.setShowTags(isChecked));

        switch (settings.getDefaultSort()) {
            case ISSUER:
                binding.defaultSortIssuer.setChecked(true);
                break;
            case LABEL:
                binding.defaultSortLabel.setChecked(true);
                break;
            case NEWEST:
                binding.defaultSortNewest.setChecked(true);
                break;
            case MANUAL:
            default:
                binding.defaultSortManual.setChecked(true);
                break;
        }
        binding.defaultSortGroup.setOnCheckedStateChangeListener((group, checkedIds) -> {
            if (binding.defaultSortIssuer.isChecked()) {
                settings.setDefaultSort(AccountQuery.Sort.ISSUER);
            } else if (binding.defaultSortLabel.isChecked()) {
                settings.setDefaultSort(AccountQuery.Sort.LABEL);
            } else if (binding.defaultSortNewest.isChecked()) {
                settings.setDefaultSort(AccountQuery.Sort.NEWEST);
            } else {
                settings.setDefaultSort(AccountQuery.Sort.MANUAL);
            }
        });
    }
}
