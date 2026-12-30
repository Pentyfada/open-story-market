/** Sends email with Resend (https://resend.com). Swap this file to use another service. */
export async function sendEmail(env, to, subject, text) {
  if (!env.RESEND_API_KEY) throw new Error('Email is not set up');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text }),
  });
  if (!res.ok) throw new Error(`Email failed with status ${res.status}`);
}

export const sendSignInLink = (env, email, link) => sendEmail(env, email, 'Your Open Story Market sign-in link',
  `Open this link to sign in. It works once, for 15 minutes.\n\n${link}\n\nIf you did not ask for it, ignore this email.`);
