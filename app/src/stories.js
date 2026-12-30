import { now } from './auth.js';

export const FORMATS = ['Feature screenplay', 'TV series', 'Short film', 'Stage play', 'Novel', 'Short story', 'Treatment', 'Story idea'];
export const GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'Historical', 'Horror', 'Musical', 'Romance', 'Science fiction', 'Thriller', 'Other'];
export const MAX_SCRIPT_BYTES = 10 * 1024 * 1024;
export const MAX_STORIES = 50;

const LIMITS = { title: 120, language: 40, country: 60, logline: 300, synopsis: 3000, budget: 80, team: 300 };

/** Accepts only YouTube and Vimeo links, and keeps just the video's id. */
export function parseTeaser(value) {
  const text = String(value ?? '').trim();
  if (!text) return { provider: null, id: null };
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id;
  if (host === 'youtu.be') id = parts[0];
  else if (host === 'youtube.com' || host === 'm.youtube.com') id = parts[0] === 'watch' ? url.searchParams.get('v') : parts[0] === 'shorts' ? parts[1] : null;
  if (id !== undefined) return /^[\w-]{11}$/.test(id ?? '') ? { provider: 'youtube', id } : null;
  if (host === 'vimeo.com' && /^\d{6,12}$/.test(parts[0] ?? '') && parts.length === 1) return { provider: 'vimeo', id: parts[0] };
  return null;
}

/** Returns { values } or { error }. */
export function readStoryForm(body) {
  const values = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    values[field] = String(body[field] ?? '').trim();
    if (values[field].length > max) return { error: `The ${field} is too long (limit ${max} characters).` };
  }
  if (!values.title) return { error: 'Give your story a title. A working title is fine.' };
  if (!FORMATS.includes(body.format)) return { error: 'Choose a format.' };
  if (!GENRES.includes(body.genre)) return { error: 'Choose a genre.' };
  const teaser = parseTeaser(body.teaser);
  if (!teaser) return { error: 'The teaser must be a YouTube or Vimeo video link starting with https.' };
  Object.assign(values, {
    format: body.format, genre: body.genre,
    logline_public: body.logline_public === 'yes' ? 1 : 0,
    teaser_provider: teaser.provider, teaser_id: teaser.id,
  });
  return { values };
}

/** Checks the file's first bytes, not just its name. */
export async function readScript(file) {
  if (!file || typeof file === 'string' || file.size === 0) return { script: null };
  if (file.size > MAX_SCRIPT_BYTES) return { error: 'The script must be 10 MB or smaller.' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const starts = (...sig) => sig.every((b, i) => bytes[i] === b);
  const ext = file.name.toLowerCase().split('.').pop();
  const ok = (ext === 'pdf' && starts(0x25, 0x50, 0x44, 0x46)) || (ext === 'docx' && starts(0x50, 0x4b, 0x03, 0x04));
  if (!ok) return { error: 'Upload a PDF or Word (.docx) file.' };
  const name = file.name.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(-100) || `script.${ext}`;
  return { script: { bytes, name } };
}

export async function isVerifiedBuyer(db, user) {
  if (!user?.roles.includes('buyer')) return false;
  return Boolean(await db.prepare('SELECT 1 FROM buyer_verifications WHERE user_id = ?').bind(user.id).first());
}

/**
 * The one place that decides what a person may see of a story.
 * Returns null if they may not see it at all. The script is never included.
 */
export function visibleStory(story, user, verifiedBuyer) {
  if (!story) return null;
  const owner = user?.id === story.owner_id;
  if (!owner && !story.published_at) return null;
  const full = owner || verifiedBuyer;
  const { id, title, format, genre, language, country, teaser_provider, teaser_id, published_at } = story;
  const view = { id, title, format, genre, language, country, teaser_provider, teaser_id, published_at, owner };
  if (full || story.logline_public) view.logline = story.logline;
  if (full) Object.assign(view, { synopsis: story.synopsis, budget: story.budget, team: story.team });
  return view;
}

export const getStory = (db, id) => db.prepare('SELECT * FROM stories WHERE id = ?').bind(id).first();

export async function listOwn(db, ownerId) {
  return (await db.prepare('SELECT id, title, format, genre, published_at, script_key FROM stories WHERE owner_id = ? ORDER BY updated_at DESC').bind(ownerId).all()).results;
}

export async function listPublished(db, filters) {
  const where = ['published_at IS NOT NULL'];
  const args = [];
  for (const field of ['genre', 'format', 'language', 'country']) {
    if (filters[field]) { where.push(`${field} = ? COLLATE NOCASE`); args.push(filters[field]); }
  }
  return (await db.prepare(`SELECT * FROM stories WHERE ${where.join(' AND ')} ORDER BY published_at DESC LIMIT 50`).bind(...args).all()).results;
}

export async function filterChoices(db) {
  const pick = async (field) => (await db.prepare(`SELECT DISTINCT ${field} AS v FROM stories WHERE published_at IS NOT NULL AND ${field} <> '' ORDER BY v`).all()).results.map((r) => r.v);
  return { language: await pick('language'), country: await pick('country') };
}

/** Creates or updates a draft. A new script replaces, and deletes, the old one. */
export async function saveStory(env, ownerId, existing, values, script) {
  const id = existing?.id ?? crypto.randomUUID();
  const t = now();
  let { script_key = null, script_name = null } = existing ?? {};
  if (script) {
    script_key = `scripts/${crypto.randomUUID()}`;
    script_name = script.name;
    await env.FILES.put(script_key, script.bytes);
  }
  const data = { ...values, script_key, script_name, updated_at: t };
  const cols = Object.keys(data);
  if (existing) {
    await env.DB.prepare(`UPDATE stories SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND owner_id = ?`)
      .bind(...cols.map((c) => data[c]), id, ownerId).run();
    if (script && existing.script_key) await env.FILES.delete(existing.script_key);
  } else {
    await env.DB.prepare(`INSERT INTO stories (id, owner_id, created_at, ${cols.join(', ')}) VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')})`)
      .bind(id, ownerId, t, ...cols.map((c) => data[c])).run();
  }
  return id;
}

export async function publish(db, story) {
  if (story.taken_down) return 'This story was taken down. Contact us about it.';
  if (!story.logline) return 'Add a logline before publishing.';
  const t = now();
  await db.prepare('UPDATE stories SET published_at = ?, rights_confirmed_at = ?, updated_at = ? WHERE id = ?').bind(t, t, t, story.id).run();
  return null;
}

export const unpublish = (db, story) => db.prepare('UPDATE stories SET published_at = NULL WHERE id = ?').bind(story.id).run();

export async function deleteStory(env, story) {
  if (story.script_key) await env.FILES.delete(story.script_key);
  await env.DB.prepare('DELETE FROM stories WHERE id = ?').bind(story.id).run();
}
