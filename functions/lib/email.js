import { claimEmailSend } from './email-budget.js';
import { formatCentral } from './time.js';

export class EmailConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmailConfigError';
    this.status = 503;
    this.code = 'resend_not_configured';
  }
}

export class EmailBudgetError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmailBudgetError';
    this.status = 503;
    this.code = 'email_daily_cap';
  }
}

/**
 * @param {object} env
 * @param {{ to: string|string[], subject: string, html: string, text?: string, purpose?: 'auth'|'notify' }} opts
 */
export async function sendEmail(env, { to, subject, html, text, purpose = 'notify' }) {
  if (!env.RESEND_API_KEY) {
    throw new EmailConfigError(
      'Email isn’t configured yet — add the RESEND_API_KEY secret in the Cloudflare Pages dashboard (Settings → Variables and secrets). Sign-in links and cleaned-up notifications can’t send without it.'
    );
  }

  const claimed = await claimEmailSend(env, purpose);
  if (!claimed) {
    throw new EmailBudgetError(
      purpose === 'auth'
        ? 'We’ve hit today’s email limit. Please try signing in again tomorrow — sorry for the leafy traffic jam.'
        : 'Notification emails are paused for today to stay under our free email plan. Sign-in links still get priority.'
    );
  }

  const from = env.EMAIL_FROM || 'TreeOneOne <notifications@treeoneone.org>';

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      text,
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.message || body?.error || `Resend error (${res.status})`;
    throw new Error(msg);
  }
  return body;
}

export function magicLinkEmail({ appUrl, link, code }) {
  const codeDigits = String(code || '').replace(/\D/g, '').slice(0, 6);
  const codeBlock = codeDigits
    ? `
        <p style="margin: 24px 0 8px; font-size:14px; color:#6c747a;">
          Or enter this code in the TreeOneOne app (home screen or browser):
        </p>
        <p style="font-size:32px; letter-spacing:0.28em; font-weight:800; color:#0C1B2E; margin:0 0 20px;">
          ${codeDigits}
        </p>
      `
    : '';
  const codeText = codeDigits
    ? `\nOr enter this code in the TreeOneOne app: ${codeDigits}\n`
    : '';

  return {
    subject: 'Your TreeOneOne sign-in link',
    html: `
      <div style="font-family: Barlow, Helvetica, Arial, sans-serif; color: #0C1B2E; line-height: 1.5;">
        <h1 style="font-family: Georgia, serif; color: #1ea962;">TreeOneOne</h1>
        <p>Hey there, sapling.</p>
        <p>Tap the button below to sign in. This link (and code) work once and expire in 15 minutes.</p>
        <p style="margin: 28px 0;">
          <a href="${link}" style="background:#83c30c;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700;">
            Sign in to TreeOneOne
          </a>
        </p>
        ${codeBlock}
        <p style="font-size:14px;color:#6c747a;">
          On iPhone: if you opened this in Safari but use the home-screen app, switch back to the app after tapping the link — or just type the code there.
        </p>
        <p style="font-size:14px;color:#6c747a;">If you didn’t ask for this, you can ignore it. Branches happen.</p>
        <p style="font-size:12px;color:#A0A0A0;">Or paste this URL:<br>${link}</p>
        <p style="font-size:12px;color:#A0A0A0;">${appUrl}</p>
      </div>
    `,
    text: `Sign in to TreeOneOne:\n\n${link}\n${codeText}\nThis link and code work once and expire in 15 minutes.\nOn iPhone: after opening the link in Safari, switch back to the home-screen app — or enter the code there.\nIf you didn’t ask for this, ignore this email.`,
  };
}

export function cleanedUpEmail({ address, afterPhotoUrl, trimmedAt }) {
  const when = formatCentral(trimmedAt);
  const whenHtml = when
    ? `<p style="font-size:14px;color:#6c747a;">Marked trimmed ${escapeHtml(when)}.</p>`
    : '';
  const whenText = when ? `\nMarked trimmed ${when}.\n` : '';
  const photoBlock = afterPhotoUrl
    ? `<p>Here’s the after photo: <a href="${afterPhotoUrl}">${afterPhotoUrl}</a></p>`
    : '';
  const photoText = afterPhotoUrl ? `\nAfter photo: ${afterPhotoUrl}\n` : '';

  return {
    subject: 'Your TreeOneOne spot got trimmed!',
    html: `
      <div style="font-family: Barlow, Helvetica, Arial, sans-serif; color: #0C1B2E; line-height: 1.5;">
        <h1 style="font-family: Georgia, serif; color: #1ea962;">Branch be gone</h1>
        <p>Good news: the spot you flagged at <strong>${escapeHtml(address)}</strong> has been marked trimmed.</p>
        ${whenHtml}
        ${photoBlock}
        <p>Thanks for keeping faces (and bikes) branch-free.</p>
        <p>— TreeOneOne</p>
      </div>
    `,
    text: `Good news: the spot you flagged at ${address} has been marked trimmed.${whenText}${photoText}\nThanks for keeping faces (and bikes) branch-free.\n— TreeOneOne`,
  };
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
