-- Erases every account, chat, message and post. Keeps the groups, channels and their rules. Cannot be undone.
BEGIN;
DELETE FROM conversations;
DELETE FROM posts;
UPDATE spaces SET last_seq = 0, contact_id = NULL, photo_id = NULL;
DELETE FROM admin_log;
DELETE FROM security_events;
DELETE FROM rate_limits;
DELETE FROM users;
COMMIT;
