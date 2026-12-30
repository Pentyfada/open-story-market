// What Cloudflare runs: the website, the chat rooms and the daily reminders.
import app from './index.js';
import { sendReminders } from './reminders.js';

export { ChatRoom } from './chat-room.js';

export default {
  fetch: app.fetch,
  scheduled: (event, env, ctx) => ctx.waitUntil(sendReminders(env)),
};
