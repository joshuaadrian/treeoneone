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
 * @param {{ to: string|string[], subject: string, html: string, text?: string, purpose?: 'auth'|'notify', skipBudget?: boolean }} opts
 */
export async function sendEmail(
  env,
  { to, subject, html, text, purpose = 'notify', skipBudget = false }
) {
  if (!env.RESEND_API_KEY) {
    throw new EmailConfigError(
      'Email isn’t configured yet — add the RESEND_API_KEY secret in the Cloudflare Pages dashboard (Settings → Variables and secrets). Sign-in PINs and cleaned-up notifications can’t send without it.'
    );
  }

  if (!skipBudget) {
    const claimed = await claimEmailSend(env, purpose);
    if (!claimed) {
      throw new EmailBudgetError(
        purpose === 'auth'
          ? 'We’ve hit today’s sign-in email limit. Please try again tomorrow.'
          : 'Notification emails are paused for today to stay under our free email plan. Sign-in PINs still get priority.'
      );
    }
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

/** PIN-only sign-in email — no magic links / URLs (links open outside the installed app). */
export function pinLoginEmail({ pin, requestedAt, city }) {
  const digits = String(pin || '')
    .replace(/\D/g, '')
    .slice(0, 4)
    .padStart(4, '0');
  const when = requestedAt ? formatCentral(requestedAt) : '';
  const where = city ? String(city) : '';
  const metaBits = [
    when ? `Requested ${when}` : null,
    where ? `near ${where}` : null,
  ].filter(Boolean);
  const metaHtml = metaBits.length
    ? `<p style="font-size:14px;color:#6c747a;margin:0 0 18px;">${escapeHtml(metaBits.join(' · '))}.</p>`
    : '';
  const metaText = metaBits.length ? `${metaBits.join(' · ')}.\n` : '';

  return {
    subject: `Your TreeOneOne PIN: ${digits}`,
    html: `
      <div style="font-family: Barlow, Helvetica Neue, Helvetica, Arial, sans-serif; color: #0C1B2E; line-height: 1.5; max-width: 480px; margin: 0 auto;">
        <h1 style="font-family: Georgia, 'Times New Roman', serif; color: #b24d81; font-size: 28px; margin: 0 0 12px;">TreeOneOne</h1>
        <p style="margin: 0 0 8px;">Hey there, sapling.</p>
        <p style="margin: 0 0 20px;">Enter this PIN in the TreeOneOne app to sign in:</p>
        ${metaHtml}
        <p style="font-size:42px; letter-spacing:0.35em; font-weight:800; color:#0C1B2E; margin:8px 0 24px; font-variant-numeric: tabular-nums;">
          ${digits}
        </p>
        <p style="font-size:14px;color:#6c747a;margin:0 0 10px;">
          It expires in 10 minutes and works once. Open TreeOneOne (home screen or browser), stay on the sign-in screen, and type the PIN there.
        </p>
        <p style="font-size:14px;color:#6c747a;margin:0 0 10px;">No link needed — tapping email links can open the wrong browser.</p>
        <p style="font-size:14px;color:#6c747a;margin:0;">If you didn’t ask for this, ignore it. Branches happen.</p>
      </div>
    `,
    text: `Your TreeOneOne sign-in PIN: ${digits}\n\n${metaText}Enter it in the TreeOneOne app (home screen or browser). It expires in 10 minutes and works once.\nNo link needed.\nIf you didn’t ask for this, ignore this email.`,
  };
}

/** @deprecated Use pinLoginEmail — kept so old imports don’t explode mid-deploy. */
export function magicLinkEmail(opts = {}) {
  return pinLoginEmail({
    pin: opts.code || opts.pin || '0000',
    requestedAt: opts.requestedAt,
    city: opts.city,
  });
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
