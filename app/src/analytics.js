// Numbers about one story, for its writer. Counts only: no names, so viewers stay private.
import { now } from './auth.js';

export const hasPass = async (db, userId) => Boolean(await db.prepare(
  "SELECT 1 FROM premium_passes WHERE user_id = ? AND status = 'active' AND ends_at > ?").bind(userId, now()).first());

export async function storyNumbers(db, storyId) {
  const all = async (sql, ...v) => (await db.prepare(sql).bind(storyId, ...v).all()).results;
  const [totals] = await all(`SELECT
      (SELECT COUNT(*) FROM follows WHERE story_id = ?1) AS follows,
      (SELECT COUNT(*) FROM follows WHERE story_id = ?1 AND at > ?2) AS newFollows,
      (SELECT COUNT(*) FROM votes WHERE story_id = ?1) AS votes,
      (SELECT COUNT(*) FROM deals WHERE story_id = ?1) AS requests,
      (SELECT COUNT(*) FROM nda_signatures WHERE story_id = ?1) AS signed,
      (SELECT COUNT(*) FROM view_log v JOIN deals d ON d.id = v.deal_id WHERE d.story_id = ?1) AS views`, now() - 30 * 86400);
  return {
    totals,
    months: await all('SELECT month, COUNT(*) AS n FROM votes WHERE story_id = ?1 GROUP BY month ORDER BY month DESC LIMIT 6'),
    stages: await all('SELECT stage, COUNT(*) AS n FROM deals WHERE story_id = ?1 GROUP BY stage'),
  };
}
