// Persistence helpers for the patient's chat history.

import { query } from './db';
import { detectLang, type Lang } from './lang';

export interface StoredMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: Date;
}

export async function saveChatMessage(userId: number, role: 'user' | 'assistant', content: string): Promise<void> {
  await query('INSERT INTO chat_messages (user_id, role, content) VALUES ($1, $2, $3)', [userId, role, content]);
}

/** Most recent `limit` messages in chronological order (oldest first). */
export async function getRecentMessages(userId: number, limit = 60): Promise<StoredMessage[]> {
  const res = await query<StoredMessage>(
    `SELECT id, role, content, created_at FROM (
       SELECT id, role, content, created_at FROM chat_messages
       WHERE user_id = $1 ORDER BY id DESC LIMIT $2
     ) recent ORDER BY id ASC`,
    [userId, limit]
  );
  return res.rows;
}

/** Language of the patient's most recent message (used to pick reply templates for Confirm/Cancel). */
export async function getLastUserLang(userId: number): Promise<Lang> {
  const res = await query<{ content: string }>(
    `SELECT content FROM chat_messages WHERE user_id = $1 AND role = 'user' ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  return res.rows[0] ? detectLang(res.rows[0].content) : 'en';
}
