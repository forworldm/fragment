package com.example.codepop.ui.transfer;

import android.text.Editable;
import android.widget.EditText;

final class SensitiveInputs {
    private SensitiveInputs() {
    }

    static char[] readChars(EditText input) {
        Editable editable = input.getText();
        if (editable == null || editable.length() == 0) {
            return new char[0];
        }
        char[] chars = new char[editable.length()];
        editable.getChars(0, editable.length(), chars, 0);
        return chars;
    }

    static void clearInput(EditText input) {
        Editable editable = input.getText();
        if (editable != null) {
            editable.clear();
        }
    }

}
