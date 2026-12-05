// Password hashing with Argon2id using Node's built-in crypto.argon2 (Node ≥ 24.7, no native addon).
// Stored in the standard PHC string format: $argon2id$v=19$m=65536,t=3,p=4$<salt>$<hash>
// Namespace import on purpose: a named `import { argon2 }` fails at module-link time on older Node with a
// confusing SyntaxError before any of our code can run (ERRORS.md E007). Checked below with a clear message.
import * as crypto from 'node:crypto';

const { randomBytes, timingSafeEqual } = crypto;
if (typeof crypto.argon2 !== 'function') {
  throw new Error(
    `Node ${process.versions.node} has no crypto.argon2: this project needs Node >= 24.7 (see .nvmrc). Run \`nvm install && nvm use\`.`,
  );
}
const argon2 = crypto.argon2;

// OWASP-recommended baseline for Argon2id (64 MiB, 3 passes, 4 lanes).
const PARAMS = { memory: 65_536, passes: 3, parallelism: 4, tagLength: 32 } as const;

const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '');

function derive(
  password: string,
  nonce: Buffer,
  p: { memory: number; passes: number; parallelism: number; tagLength: number },
) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2('argon2id', { message: password, nonce, ...p }, (err, key) =>
      err ? reject(err) : resolve(Buffer.from(key)),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, PARAMS);
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(salt)}$${b64(hash)}`;
}

/** Constant-time verification. Returns false (never throws) for malformed hashes. */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(stored);
  if (!m) return false;
  const [, memory, passes, parallelism, saltB64, hashB64] = m;
  const expected = Buffer.from(hashB64!, 'base64');
  const actual = await derive(password, Buffer.from(saltB64!, 'base64'), {
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    tagLength: expected.length,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * A real hash of a random password, used to spend the same time when the email doesn't exist,
 * so attackers can't tell "unknown email" from "wrong password" by timing.
 */
let dummyHash: Promise<string> | undefined;
export const getDummyHash = (): Promise<string> => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));
