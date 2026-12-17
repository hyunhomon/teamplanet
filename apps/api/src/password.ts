import { scrypt, timingSafeEqual } from "node:crypto";

const version = "scrypt-v1";
const options = { N: 2 ** 14, r: 8, p: 5 };
const digestBytes = 32;
const dummySalt = "0".repeat(32);

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, digestBytes, options, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
  const hash = await derive(password, salt);
  return `${version}$${salt}$${hash.toString("hex")}`;
}

export async function matchesPassword(password: string, stored: string | null) {
  const [format, salt, hash] = stored?.split("$") ?? [];
  const valid = format === version && !!salt && /^[0-9a-f]{32}$/.test(salt) && !!hash && /^[0-9a-f]{64}$/.test(hash);
  // Run the same derivation for missing credentials so login does not reveal account existence.
  const actual = await derive(password, valid ? salt : dummySalt);
  const expected = valid ? Buffer.from(hash, "hex") : Buffer.alloc(digestBytes);
  return timingSafeEqual(actual, expected) && valid;
}
