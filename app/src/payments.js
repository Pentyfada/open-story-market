// Flutterwave (v3). Money is collected into Orcupie's account; readers are paid from its dashboard after delivery.
import { now, sha256 } from './auth.js';

const API = 'https://api.flutterwave.com/v3';

/** "simulated" takes no money. "test" and "live" must have matching keys, so one is never mistaken for the other. */
export function mode(env) {
  if (env.PAYMENTS === 'simulated') return 'simulated';
  if (!['test', 'live'].includes(env.PAYMENTS) || !env.FLW_SECRET_KEY || !env.FLW_SECRET_HASH || !env.PAYOUT_KEY) return null;
  return env.FLW_SECRET_KEY.startsWith('FLWSECK_TEST') === (env.PAYMENTS === 'test') ? env.PAYMENTS : null;
}

async function call(env, path, body) {
  const res = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${env.FLW_SECRET_KEY}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.status !== 'success') throw new Error(`Flutterwave ${path}: ${res.status} ${json?.message ?? ''}`);
  return json.data;
}

/** Returns the address of Flutterwave's own payment page. Card and bank details are only ever typed there. */
export async function checkout(env, order, email, origin, { back = `/orders/${order.id}/paid`, description = 'Reader report' } = {}) {
  const data = await call(env, '/payments', {
    tx_ref: `${order.id}.${crypto.randomUUID().slice(0, 8)}`,
    amount: order.price_cents / 100,
    currency: 'USD',
    redirect_url: origin + back,
    customer: { email },
    customizations: { title: 'Open Story Market', description },
  });
  return data.link;
}

/** Asks Flutterwave about a payment. What a browser or webhook says is never trusted by itself. */
export const verify = (env, txId) => call(env, `/transactions/${encodeURIComponent(txId)}/verify`);

export async function refund(env, orderId, txId, cents) {
  const claimed = await env.DB.prepare("INSERT OR IGNORE INTO refunds (tx_id, order_id, amount_cents, status, at) VALUES (?, ?, ?, 'sending', ?) RETURNING tx_id")
    .bind(txId, orderId, cents, now()).first();
  if (!claimed) return;
  let status = 'sent';
  try { await call(env, `/transactions/${encodeURIComponent(txId)}/refund`, { amount: cents / 100 }); }
  catch (e) { console.error(e.message); status = 'failed'; }
  await env.DB.prepare('UPDATE refunds SET status = ? WHERE tx_id = ?').bind(status, txId).run();
}

export async function fromFlutterwave(env, header) {
  return Boolean(env.FLW_SECRET_HASH && header) && (await sha256(header)) === (await sha256(env.FLW_SECRET_HASH));
}
