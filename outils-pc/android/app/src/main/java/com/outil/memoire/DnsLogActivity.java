package com.outil.memoire;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.Editable;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextWatcher;
import android.text.style.ForegroundColorSpan;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;
import java.util.Locale;

public class DnsLogActivity extends Activity {

    private static final int COL_BG = Color.rgb(22, 24, 28);
    private static final int COL_PANEL = Color.rgb(32, 35, 41);
    private static final int COL_TEXT = Color.rgb(232, 234, 238);
    private static final int COL_MUTED = Color.rgb(150, 156, 166);
    private static final int COL_ACCENT = Color.rgb(64, 158, 255);
    private static final int COL_WARN = Color.rgb(255, 138, 61);
    private static final int COL_OK = Color.rgb(78, 201, 120);

    private EditText etSearch;
    private TextView tvCount;
    private TextView tvLog;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        DnsLog.ensureLoaded(this);
        setContentView(buildUi());
        refreshList();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshList();
    }

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(COL_BG);
        root.setPadding(dp(14), dp(12), dp(14), dp(8));

        root.addView(label("Journal DNS", 18, COL_TEXT, true));

        TextView subtitle = label(
                "Requêtes récentes et blocages · recherche et effacement",
                11, COL_MUTED, false);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subParams.topMargin = dp(2);
        subtitle.setLayoutParams(subParams);
        root.addView(subtitle);

        etSearch = new EditText(this);
        etSearch.setHint("Rechercher un domaine…");
        etSearch.setHintTextColor(COL_MUTED);
        etSearch.setTextColor(COL_TEXT);
        etSearch.setTextSize(12);
        etSearch.setSingleLine(true);
        etSearch.setBackgroundColor(COL_PANEL);
        etSearch.setPadding(dp(8), dp(6), dp(8), dp(6));
        LinearLayout.LayoutParams searchParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(38));
        searchParams.topMargin = dp(10);
        etSearch.setLayoutParams(searchParams);
        etSearch.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                refreshList();
            }
        });
        root.addView(etSearch);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams actionsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionsParams.topMargin = dp(8);
        actions.setLayoutParams(actionsParams);

        Button refresh = actionButton("Rafraîchir", false);
        LinearLayout.LayoutParams refreshParams = new LinearLayout.LayoutParams(0, dp(38), 1f);
        refreshParams.setMargins(0, 0, dp(6), 0);
        refresh.setLayoutParams(refreshParams);
        refresh.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                refreshList();
            }
        });
        actions.addView(refresh);

        Button clear = actionButton("Effacer", false);
        clear.setLayoutParams(new LinearLayout.LayoutParams(0, dp(38), 1f));
        clear.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                confirmClear();
            }
        });
        actions.addView(clear);
        root.addView(actions);

        tvCount = label("", 10, COL_MUTED, false);
        LinearLayout.LayoutParams countParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        countParams.topMargin = dp(8);
        tvCount.setLayoutParams(countParams);
        root.addView(tvCount);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(COL_PANEL);
        scroll.setFillViewport(true);
        LinearLayout.LayoutParams scrollParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        scrollParams.topMargin = dp(8);
        scroll.setLayoutParams(scrollParams);

        tvLog = new TextView(this);
        tvLog.setTextColor(COL_TEXT);
        tvLog.setTextSize(11);
        tvLog.setTypeface(Typeface.MONOSPACE);
        tvLog.setLineSpacing(dp(3), 1f);
        tvLog.setPadding(dp(10), dp(10), dp(10), dp(10));
        tvLog.setTextIsSelectable(true);
        scroll.addView(tvLog);
        root.addView(scroll);

        return root;
    }

    private void refreshList() {
        if (tvLog == null) return;
        List<DnsLog.Entry> entries = DnsLog.snapshot();
        String query = etSearch == null ? ""
                : etSearch.getText().toString().trim().toLowerCase(Locale.ROOT);
        SpannableStringBuilder text = new SpannableStringBuilder();
        int shown = 0;
        for (int i = entries.size() - 1; i >= 0; i--) {
            DnsLog.Entry entry = entries.get(i);
            if (!query.isEmpty() && !entry.domain.toLowerCase(Locale.ROOT).contains(query)) {
                continue;
            }
            shown++;
            String prefix = DnsLog.time(entry.timestamp) + "  ";
            String status = entry.blocked ? "BLOQUÉ " : "OK     ";
            int start = text.length();
            text.append(prefix).append(status).append("  ").append(entry.domain).append("\n");
            int statusStart = start + prefix.length();
            int statusEnd = statusStart + status.length();
            text.setSpan(new ForegroundColorSpan(entry.blocked ? COL_WARN : COL_OK),
                    statusStart, statusEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }

        if (shown == 0) {
            tvLog.setTextColor(COL_MUTED);
            tvLog.setText(query.isEmpty()
                    ? "Aucune requête enregistrée pour le moment."
                    : "Aucun domaine ne correspond à « " + query + " ».");
        } else {
            tvLog.setTextColor(COL_TEXT);
            tvLog.setText(text);
        }
        tvCount.setText(shown + " entrée(s) affichée(s) sur " + entries.size());
    }

    private void confirmClear() {
        new AlertDialog.Builder(this)
                .setTitle("Effacer le journal ?")
                .setMessage("Toutes les requêtes enregistrées seront supprimées.")
                .setPositiveButton("Effacer", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        DnsLog.clear(DnsLogActivity.this);
                        refreshList();
                        Toast.makeText(DnsLogActivity.this, "Journal effacé.",
                                Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton("Annuler", null)
                .show();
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
