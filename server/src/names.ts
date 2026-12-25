import type { Q } from './db.ts';
import { AppError } from './errors.ts';

const swaps: Record<string, string> = {
  '0': 'o', '1': 'l', i: 'l', '|': 'l', '3': 'e', '4': 'a', '@': 'a', '5': 's', $: 's', '7': 't', '8': 'b',
  // Cyrillic and Greek letters that look like Latin ones
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', ѕ: 's', і: 'l', ј: 'j', ԁ: 'd', һ: 'h', ո: 'n', м: 'm', т: 't', в: 'b', к: 'k', н: 'h', г: 'r',
  α: 'a', ο: 'o', ι: 'l', ν: 'v', ρ: 'p', ε: 'e', κ: 'k', τ: 't', υ: 'u',
};

/** Reduces a name to its rough shape, so "J0rd_Shlvam" and "jordshivam" match. */
export const skeleton = (name: string) =>
  [...name.normalize('NFKD').toLowerCase()]
    .map((c) => swaps[c] ?? c)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w');

const protectedWords = ['jordshivam', 'jordchat', 'officialjord', 'jordofficial'].map(skeleton);
const reservedNames = new Set(['admin', 'administrator', 'support', 'customersupport', 'moderator', 'official', 'help', 'security', 'staff', 'owner', 'system', 'verified', 'null', 'undefined'].map(skeleton));

async function looksOfficial(q: Q, name: string, exceptUserId?: string) {
  const shape = skeleton(name);
  if (reservedNames.has(shape) || protectedWords.some((word) => shape.includes(word))) return true;
  const verified = await q.query('SELECT id, username_skeleton, display_name FROM users WHERE verified');
  return verified.rows.some((u) => u.id !== exceptUserId && (u.username_skeleton === shape || skeleton(u.display_name) === shape));
}

export const usernamePattern = '^[a-z][a-z0-9_]{2,19}$';

export async function usernameProblem(q: Q, username: string): Promise<'taken' | 'reserved' | null> {
  if ((await q.query('SELECT 1 FROM users WHERE username = $1', [username])).rowCount) return 'taken';
  return (await looksOfficial(q, username)) ? 'reserved' : null;
}

export async function cleanDisplayName(q: Q, raw: string, user?: { id: string; verified: boolean }) {
  // Control and direction-changing characters can disguise a name.
  const name = raw.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new AppError(400, 'bad_name', 'Enter a name of 1 to 40 characters.');
  if (/[✓✔☑✅]/u.test(name)) throw new AppError(400, 'bad_name', 'Names cannot contain tick symbols.');
  if (!user?.verified && (await looksOfficial(q, name, user?.id)))
    throw new AppError(400, 'name_reserved', 'That name looks like an official account. Choose another.');
  return name;
}

const common = ['password', 'qwerty', '123456', 'jordchat', 'bgmi', 'iloveyou', 'abc123', 'admin'];
export function checkNewPassword(password: string, username: string) {
  const lower = password.toLowerCase();
  const rest = [username, ...common].reduce((left, word) => left.replaceAll(word, ''), lower);
  if (password.length < 10) throw new AppError(400, 'weak_password', 'Use at least 10 characters.');
  if (new Set(lower).size < 5 || rest.length < 5) throw new AppError(400, 'weak_password', 'That password is too easy to guess.');
}
