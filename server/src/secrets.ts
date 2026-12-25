import { createHash, randomBytes, randomInt } from 'node:crypto';
import argon2 from 'argon2';

const options = { type: argon2.argon2id as 2, memoryCost: 65536, timeCost: 3, parallelism: 1 };

// Each hash uses 64 MB. A small queue stops a login flood from using all memory.
let active = 0;
const waiting: (() => void)[] = [];
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (active >= 4) await new Promise<void>((go) => waiting.push(go));
  else active++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export const hashPassword = (password: string) => limited(() => argon2.hash(password, options));
const dummy = hashPassword(randomBytes(16).toString('hex'));

/** Takes the same time whether or not the account exists. */
export async function checkPassword(hash: string | undefined, password: string) {
  const target = hash ?? (await dummy);
  return (await limited(() => argon2.verify(target, password))) && hash !== undefined;
}

export const newToken = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest();
export const newDeviceId = () => randomBytes(8).toString('hex').toUpperCase();

const letters = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
/** Ten codes of 16 characters, about 78 bits each, so a fast hash is enough. */
export const newRecoveryCodes = () =>
  Array.from({ length: 10 }, () =>
    Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('')).join('-'));
export const recoveryHash = (code: string) => digest('recovery:' + code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
