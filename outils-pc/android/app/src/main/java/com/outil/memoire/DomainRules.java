package com.outil.memoire;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public final class DomainRules {

    private static final String PREFS = "outil";
    private static final String KEY_WHITELIST = "dns_whitelist";
    private static final String KEY_BLACKLIST = "dns_blacklist";

    private static volatile Set<String> whitelist = Collections.emptySet();
    private static volatile Set<String> blacklist = Collections.emptySet();
    private static boolean loaded = false;

    private DomainRules() {
    }

    public static synchronized void ensureLoaded(Context context) {
        if (loaded) return;
        loaded = true;
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        whitelist = new HashSet<String>(prefs.getStringSet(
                KEY_WHITELIST, Collections.<String>emptySet()));
        blacklist = new HashSet<String>(prefs.getStringSet(
                KEY_BLACKLIST, Collections.<String>emptySet()));
    }

    public static boolean isWhitelisted(String domain) {
        return matches(whitelist, domain);
    }

    public static boolean isBlacklisted(String domain) {
        return matches(blacklist, domain);
    }

    public static List<String> whitelist() {
        return sorted(whitelist);
    }

    public static List<String> blacklist() {
        return sorted(blacklist);
    }

    public static synchronized boolean addWhitelist(Context context, String input) {
        ensureLoaded(context);
        String domain = normalize(input);
        if (domain == null) return false;
        Set<String> next = new HashSet<String>(whitelist);
        if (!next.add(domain)) return false;
        whitelist = next;
        save(context, KEY_WHITELIST, next);
        return true;
    }

    public static synchronized boolean removeWhitelist(Context context, String domain) {
        ensureLoaded(context);
        Set<String> next = new HashSet<String>(whitelist);
        if (!next.remove(domain)) return false;
        whitelist = next;
        save(context, KEY_WHITELIST, next);
        return true;
    }

    public static synchronized boolean addBlacklist(Context context, String input) {
        ensureLoaded(context);
        String domain = normalize(input);
        if (domain == null) return false;
        Set<String> next = new HashSet<String>(blacklist);
        if (!next.add(domain)) return false;
        blacklist = next;
        save(context, KEY_BLACKLIST, next);
        return true;
    }

    public static synchronized boolean removeBlacklist(Context context, String domain) {
        ensureLoaded(context);
        Set<String> next = new HashSet<String>(blacklist);
        if (!next.remove(domain)) return false;
        blacklist = next;
        save(context, KEY_BLACKLIST, next);
        return true;
    }

    public static String normalize(String input) {
        if (input == null) return null;
        String value = input.trim().toLowerCase(Locale.ROOT);
        if (value.startsWith("http://")) value = value.substring(7);
        if (value.startsWith("https://")) value = value.substring(8);
        int slash = value.indexOf('/');
        if (slash >= 0) value = value.substring(0, slash);
        while (value.startsWith("*.")) value = value.substring(2);
        while (value.startsWith(".")) value = value.substring(1);
        while (value.endsWith(".")) value = value.substring(0, value.length() - 1);
        if (value.isEmpty()) return null;
        if (value.contains(" ") || value.contains("\t") || value.contains(":")
                || value.contains("\\")) return null;
        String[] labels = value.split("\\.");
        for (String label : labels) {
            if (label.isEmpty()) return null;
        }
        return value;
    }

    private static boolean matches(Set<String> rules, String domain) {
        if (domain == null || rules.isEmpty()) return false;
        String candidate = domain.toLowerCase(Locale.ROOT);
        while (candidate.length() > 0) {
            if (rules.contains(candidate)) return true;
            int dot = candidate.indexOf('.');
            if (dot < 0) break;
            candidate = candidate.substring(dot + 1);
        }
        return false;
    }

    private static List<String> sorted(Set<String> values) {
        List<String> list = new ArrayList<String>(values);
        Collections.sort(list);
        return list;
    }

    private static void save(Context context, String key, Set<String> values) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putStringSet(key, new HashSet<String>(values))
                .apply();
    }
}
