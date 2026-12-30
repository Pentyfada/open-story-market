// Time-based one-time codes (RFC 6238), as used by authenticator apps.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;

export function base32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export async function codeFor(secret, step) {
  const counter = new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0, BigInt(step));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const i = mac[mac.length - 1] & 15;
  const n = ((mac[i] & 127) << 24) | (mac[i + 1] << 16) | (mac[i + 2] << 8) | mac[i + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/** Returns the matching time step (one step of clock drift allowed), or null. Used steps are refused. */
export async function matchStep(secret, code, lastStep, time = Date.now() / 1000) {
  const current = Math.floor(time / STEP_SECONDS);
  for (const step of [current - 1, current, current + 1]) {
    if (step > lastStep && (await codeFor(secret, step)) === code) return step;
  }
  return null;
}

// The authenticator secret is encrypted before it is stored. MFA_KEY is a Worker secret.
async function aesKey(passphrase) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(passphrase));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text) => Uint8Array.from(text.match(/../g), (h) => parseInt(h, 16));

export async function seal(passphrase, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(passphrase), secret);
  return `${hex(iv)}.${hex(new Uint8Array(data))}`;
}
export async function open(passphrase, sealed) {
  const [iv, data] = sealed.split('.').map(unhex);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aesKey(passphrase), data));
}
