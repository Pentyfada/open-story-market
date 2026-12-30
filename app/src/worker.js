// What Cloudflare runs: the website, the chat rooms and the daily reminders.
import app from './index.js';
import { alertStaff } from './alerts.js';
import { sendReminders } from './reminders.js';
import { sendUpdates, closeMonth } from './audience.js';

export { ChatRoom } from './chat-room.js';

export default {
  fetch: app.fetch,
  scheduled: (event, env, ctx) => ctx.waitUntil(Promise.allSettled([sendReminders(env), sendUpdates(env), closeMonth(env.DB)])
    .then((all) => all.some((r) => r.status === 'rejected')
      && alertStaff(env, 'daily', 'the daily job failed', all.filter((r) => r.status === 'rejected').map((r) => String(r.reason)).join('\n')))),
};
