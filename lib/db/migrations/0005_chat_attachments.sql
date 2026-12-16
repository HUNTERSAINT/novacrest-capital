-- Store private attachment metadata on chat messages.
ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;
