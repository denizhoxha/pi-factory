# Where notes are kept

- Notes live in `data/notes.json`, one array, newest last. Nothing else writes that file.
- A note has `id` (a counter, never reused), `text` and `at` (ISO time). No other fields.
- Times are stored in UTC and shown in the browser's own time zone.
