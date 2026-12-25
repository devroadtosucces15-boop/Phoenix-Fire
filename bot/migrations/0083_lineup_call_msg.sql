-- The lineup call post (bot/events.js publishLineupCall) records which message it posted so it can be refreshed in place
-- (refreshActiveEventPosts). These two columns were used by the code but never created, so saving them failed after posting.
ALTER TABLE events ADD COLUMN lineup_msg TEXT;
ALTER TABLE events ADD COLUMN lineup_channel TEXT;
