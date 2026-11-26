package com.outil.memoire;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

public class DomainListsActivity extends Activity {

    private static final int COL_BG = Color.rgb(22, 24, 28);
    private static final int COL_PANEL = Color.rgb(32, 35, 41);
    private static final int COL_TEXT = Color.rgb(232, 234, 238);
    private static final int COL_MUTED = Color.rgb(150, 156, 166);
    private static final int COL_ACCENT = Color.rgb(64, 158, 255);

    private EditText etWhite;
    private EditText etBlack;
    private LinearLayout whiteListBox;
    private LinearLayout blackListBox;
    private TextView tvWhiteCount;
    private TextView tvBlackCount;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        DomainRules.ensureLoaded(this);
        setContentView(buildUi());
        refreshLists();
    }

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(COL_BG);
        root.setPadding(dp(14), dp(12), dp(14), dp(8));

        root.addView(label("Listes de domaines", 18, COL_TEXT, true));

        TextView subtitle = label(
                "Priorité : liste blanche > liste noire > blocklist embarquée",
                11, COL_MUTED, false);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subParams.topMargin = dp(2);
        subtitle.setLayoutParams(subParams);
        root.addView(subtitle);

        TextView note = label(
                "Ces listes s'appliquent lorsque le blocage des publicités et traqueurs est activé.",
                10, COL_MUTED, false);
        LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        noteParams.topMargin = dp(4);
        note.setLayoutParams(noteParams);
        root.addView(note);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout.LayoutParams scrollParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        scrollParams.topMargin = dp(10);
        scroll.setLayoutParams(scrollParams);

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(0, 0, 0, dp(20));

        content.addView(label("Liste blanche", 13, COL_TEXT, true));
        TextView whiteHelp = label(
                "Les domaines et leurs sous-domaines ne seront jamais bloqués, même s'ils figurent dans la liste noire ou la blocklist.",
                10, COL_MUTED, false);
        LinearLayout.LayoutParams whiteHelpParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        whiteHelpParams.topMargin = dp(4);
        whiteHelp.setLayoutParams(whiteHelpParams);
        content.addView(whiteHelp);

        etWhite = domainField("exemple.com");
        Button addWhite = actionButton("Ajouter", true);
        LinearLayout whiteRow = inputRow(etWhite, addWhite);
        LinearLayout.LayoutParams whiteRowParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        whiteRowParams.topMargin = dp(8);
        whiteRow.setLayoutParams(whiteRowParams);
        content.addView(whiteRow);

        tvWhiteCount = label("", 10, COL_MUTED, false);
        LinearLayout.LayoutParams whiteCountParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        whiteCountParams.topMargin = dp(6);
        tvWhiteCount.setLayoutParams(whiteCountParams);
        content.addView(tvWhiteCount);

        whiteListBox = new LinearLayout(this);
        whiteListBox.setOrientation(LinearLayout.VERTICAL);
        content.addView(whiteListBox);

        addWhite.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                addDomain(etWhite, true);
            }
        });

        TextView blackTitle = label("Liste noire", 13, COL_TEXT, true);
        LinearLayout.LayoutParams blackTitleParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blackTitleParams.topMargin = dp(18);
        blackTitle.setLayoutParams(blackTitleParams);
        content.addView(blackTitle);

        TextView blackHelp = label(
                "Les domaines et leurs sous-domaines seront bloqués avant la blocklist embarquée.",
                10, COL_MUTED, false);
        LinearLayout.LayoutParams blackHelpParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blackHelpParams.topMargin = dp(4);
        blackHelp.setLayoutParams(blackHelpParams);
        content.addView(blackHelp);

        etBlack = domainField("exemple.com");
        Button addBlack = actionButton("Ajouter", true);
        LinearLayout blackRow = inputRow(etBlack, addBlack);
        LinearLayout.LayoutParams blackRowParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blackRowParams.topMargin = dp(8);
        blackRow.setLayoutParams(blackRowParams);
        content.addView(blackRow);

        tvBlackCount = label("", 10, COL_MUTED, false);
        LinearLayout.LayoutParams blackCountParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blackCountParams.topMargin = dp(6);
        tvBlackCount.setLayoutParams(blackCountParams);
        content.addView(tvBlackCount);

        blackListBox = new LinearLayout(this);
        blackListBox.setOrientation(LinearLayout.VERTICAL);
        content.addView(blackListBox);

        addBlack.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                addDomain(etBlack, false);
            }
        });

        scroll.addView(content);
        root.addView(scroll);
        return root;
    }

    private LinearLayout inputRow(EditText field, Button button) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        field.setLayoutParams(new LinearLayout.LayoutParams(0, dp(38), 1f));
        row.addView(field);
        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(38));
        buttonParams.leftMargin = dp(6);
        button.setLayoutParams(buttonParams);
        row.addView(button);
        return row;
    }

    private EditText domainField(String hint) {
        EditText field = new EditText(this);
        field.setHint(hint);
        field.setHintTextColor(COL_MUTED);
        field.setTextColor(COL_TEXT);
        field.setTextSize(12);
        field.setSingleLine(true);
        field.setBackgroundColor(COL_PANEL);
        field.setPadding(dp(8), dp(6), dp(8), dp(6));
        return field;
    }

    private void addDomain(EditText field, boolean white) {
        String domain = DomainRules.normalize(field.getText().toString());
        if (domain == null) {
            Toast.makeText(this, "Domaine invalide.", Toast.LENGTH_SHORT).show();
            return;
        }
        boolean added = white
                ? DomainRules.addWhitelist(this, domain)
                : DomainRules.addBlacklist(this, domain);
        if (!added) {
            Toast.makeText(this, "Domaine déjà présent.", Toast.LENGTH_SHORT).show();
            return;
        }
        field.setText("");
        refreshLists();
    }

    private void removeDomain(String domain, boolean white) {
        if (white) {
            DomainRules.removeWhitelist(this, domain);
        } else {
            DomainRules.removeBlacklist(this, domain);
        }
        refreshLists();
    }

    private void refreshLists() {
        List<String> white = DomainRules.whitelist();
        List<String> black = DomainRules.blacklist();
        tvWhiteCount.setText(white.size() + " domaine(s) dans la liste blanche");
        tvBlackCount.setText(black.size() + " domaine(s) dans la liste noire");
        rebuild(whiteListBox, white, true);
        rebuild(blackListBox, black, false);
    }

    private void rebuild(LinearLayout box, List<String> domains, final boolean white) {
        box.removeAllViews();
        if (domains.isEmpty()) {
            TextView empty = label("Aucun domaine.", 11, COL_MUTED, false);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            params.topMargin = dp(4);
            empty.setLayoutParams(params);
            box.addView(empty);
            return;
        }
        for (final String domain : domains) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rowParams.topMargin = dp(4);
            row.setLayoutParams(rowParams);

            TextView name = label(domain, 11, COL_TEXT, false);
            name.setTypeface(Typeface.MONOSPACE);
            name.setLayoutParams(new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            row.addView(name);

            Button remove = removeButton();
            remove.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    removeDomain(domain, white);
                }
            });
            row.addView(remove);
            box.addView(row);
        }
    }

    private Button removeButton() {
        Button button = new Button(this);
        button.setText("Retirer");
        button.setAllCaps(false);
        button.setTextSize(10);
        button.setTextColor(COL_MUTED);
        button.setBackgroundColor(COL_PANEL);
        button.setPadding(dp(8), 0, dp(8), 0);
        button.setStateListAnimator(null);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        params.leftMargin = dp(8);
        button.setLayoutParams(params);
        return button;
    }

    private TextView label(String text, float size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        if (bold) {
            view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        }
        view.setLineSpacing(dp(2), 1f);
        return view;
    }

    private Button actionButton(String text, boolean accent) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(11.5f);
        button.setTextColor(accent ? Color.WHITE : COL_TEXT);
        button.setBackgroundColor(accent ? COL_ACCENT : COL_PANEL);
        button.setPadding(dp(6), 0, dp(6), 0);
        button.setStateListAnimator(null);
        return button;
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
