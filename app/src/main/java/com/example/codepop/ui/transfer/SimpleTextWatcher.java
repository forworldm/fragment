package com.example.codepop.ui.transfer;

import android.text.Editable;
import android.text.TextWatcher;

final class SimpleTextWatcher implements TextWatcher {
    private final Runnable changed;

    SimpleTextWatcher(Runnable changed) {
        this.changed = changed;
    }

    @Override
    public void beforeTextChanged(CharSequence text, int start, int count, int after) {
    }

    @Override
    public void onTextChanged(CharSequence text, int start, int before, int count) {
    }

    @Override
    public void afterTextChanged(Editable text) {
        changed.run();
    }
}
