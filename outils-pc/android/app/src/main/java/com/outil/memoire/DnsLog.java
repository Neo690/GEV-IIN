package com.outil.memoire;

import android.content.Context;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public final class DnsLog {

    public static final int MAX_ENTRIES = 500;
    private static final String FILE_NAME = "dns_log.tsv";
    private static final long MAX_FILE_BYTES = 200 * 1024;
    private static final ArrayDeque<Entry> entries = new ArrayDeque<Entry>();
    private static boolean loaded = false;
    private static final SimpleDateFormat TIME =
            new SimpleDateFormat("dd/MM HH:mm:ss", Locale.FRANCE);

    private DnsLog() {
    }

    public static synchronized void ensureLoaded(Context context) {
        if (loaded) return;
        loaded = true;
        File file = new File(context.getFilesDir(), FILE_NAME);
        if (!file.exists()) return;
        BufferedReader reader = null;
        try {
            reader = new BufferedReader(new InputStreamReader(
                    new FileInputStream(file), StandardCharsets.UTF_8));
            String line;
            while ((line = reader.readLine()) != null) {
                Entry entry = Entry.parse(line);
                if (entry == null) continue;
                entries.addLast(entry);
                while (entries.size() > MAX_ENTRIES) entries.removeFirst();
            }
        } catch (Exception ignored) {
        } finally {
            if (reader != null) {
                try {
                    reader.close();
                } catch (Exception ignored) {
                }
            }
        }
        if (file.length() > MAX_FILE_BYTES) {
            rewrite(context);
        }
    }

    public static synchronized void add(Context context, String domain, boolean blocked) {
        ensureLoaded(context);
        Entry entry = new Entry(System.currentTimeMillis(), domain, blocked);
        entries.addLast(entry);
        while (entries.size() > MAX_ENTRIES) entries.removeFirst();
        append(context, entry);
    }

    public static synchronized List<Entry> snapshot() {
        return new ArrayList<Entry>(entries);
    }

    public static synchronized void clear(Context context) {
        entries.clear();
        File file = new File(context.getFilesDir(), FILE_NAME);
        if (file.exists()) file.delete();
    }

    public static synchronized String time(long timestamp) {
        return TIME.format(new Date(timestamp));
    }

    private static void append(Context context, Entry entry) {
        File file = new File(context.getFilesDir(), FILE_NAME);
        OutputStreamWriter writer = null;
        try {
            writer = new OutputStreamWriter(
                    new FileOutputStream(file, true), StandardCharsets.UTF_8);
            writer.write(entry.serialize());
            writer.write("\n");
        } catch (Exception ignored) {
        } finally {
            if (writer != null) {
                try {
                    writer.close();
                } catch (Exception ignored) {
                }
            }
        }
        if (file.length() > MAX_FILE_BYTES) {
            rewrite(context);
        }
    }

    private static void rewrite(Context context) {
        File file = new File(context.getFilesDir(), FILE_NAME);
        OutputStreamWriter writer = null;
        try {
            writer = new OutputStreamWriter(
                    new FileOutputStream(file, false), StandardCharsets.UTF_8);
            for (Entry entry : entries) {
                writer.write(entry.serialize());
                writer.write("\n");
            }
        } catch (Exception ignored) {
        } finally {
            if (writer != null) {
                try {
                    writer.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    public static final class Entry {
        public final long timestamp;
        public final String domain;
        public final boolean blocked;

        Entry(long timestamp, String domain, boolean blocked) {
            this.timestamp = timestamp;
            this.domain = domain;
            this.blocked = blocked;
        }

        private String serialize() {
            return timestamp + "\t" + (blocked ? "1" : "0") + "\t" + domain;
        }

        private static Entry parse(String line) {
            if (line == null) return null;
            String[] parts = line.split("\t", 3);
            if (parts.length != 3) return null;
            try {
                return new Entry(Long.parseLong(parts[0]), parts[2], "1".equals(parts[1]));
            } catch (Exception e) {
                return null;
            }
        }
    }
}
