// Video meetings with Cloudflare RealtimeKit. No recording is made.
export const configured = (env) => Boolean(env.CF_ACCOUNT_ID && env.RTK_APP_ID && env.RTK_API_TOKEN);

export async function call(env, method, path, body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/realtime/kit/${env.RTK_APP_ID}${path}`, {
    method,
    headers: { authorization: `Bearer ${env.RTK_API_TOKEN}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Video service answered ${res.status}`);
  return (await res.json()).data;
}

const roomFor = (db, dealId) => db.prepare('SELECT meeting_id FROM call_rooms WHERE deal_id = ?').bind(dealId).first();

/** Returns a pass that lets this person, and only this person, into this deal's room. */
export async function joinToken(env, deal, userId, name) {
  let room = await roomFor(env.DB, deal.id);
  if (!room) {
    const meeting = await call(env, 'POST', '/meetings', { title: `Deal room ${deal.id}` });
    await env.DB.prepare('INSERT OR IGNORE INTO call_rooms (deal_id, meeting_id) VALUES (?, ?)').bind(deal.id, meeting.id).run();
    room = await roomFor(env.DB, deal.id);
  }
  const base = `/meetings/${room.meeting_id}/participants`;
  const known = await env.DB.prepare('SELECT participant_id FROM call_participants WHERE deal_id = ? AND user_id = ?').bind(deal.id, userId).first();
  if (known) return (await call(env, 'POST', `${base}/${known.participant_id}/token`)).token;
  const person = await call(env, 'POST', base, { name, custom_participant_id: userId, preset_name: env.RTK_PRESET });
  await env.DB.prepare('INSERT OR REPLACE INTO call_participants (deal_id, user_id, participant_id) VALUES (?, ?, ?)').bind(deal.id, userId, person.id).run();
  return person.token;
}

/** When a deal room closes, nobody can get back into its video room. A failure is logged, not fatal. */
export async function removeEveryone(env, dealId) {
  if (!configured(env)) return;
  const room = await roomFor(env.DB, dealId);
  if (!room) return;
  const { results } = await env.DB.prepare('SELECT participant_id FROM call_participants WHERE deal_id = ?').bind(dealId).all();
  for (const p of results) {
    try { await call(env, 'DELETE', `/meetings/${room.meeting_id}/participants/${p.participant_id}`); }
    catch (e) { console.error(e.message); }
  }
}
