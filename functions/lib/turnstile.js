/**
 * Verify a Cloudflare Turnstile token (free). Fail closed when secret is set.
 */

export async function verifyTurnstile(env, token, ip) {
  const secret = env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // Not configured yet — allow so deploys without the secret still work in local/dev.
    // Production always has TURNSTILE_SECRET_KEY once set in Pages.
    if (env.TURNSTILE_REQUIRED === 'true') {
      const err = new Error('Sign-in protection is not configured.');
      err.status = 503;
      err.code = 'turnstile_not_configured';
      throw err;
    }
    return { skipped: true };
  }

  const response = String(token || '').trim();
  if (!response) {
    const err = new Error('Complete the security check and try again.');
    err.status = 400;
    err.code = 'turnstile_missing';
    throw err;
  }

  const body = new URLSearchParams();
  body.set('secret', secret);
  body.set('response', response);
  if (ip) body.set('remoteip', ip);

  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!data?.success) {
    const codes = data?.['error-codes'] || [];
    const reused = codes.includes('timeout-or-duplicate');
    const err = new Error(
      reused
        ? 'That security check was already used. Tap to try again.'
        : 'Security check failed. Tap to try again.'
    );
    err.status = 403;
    err.code = reused ? 'turnstile_reused' : 'turnstile_failed';
    err.codes = codes;
    throw err;
  }
  return { ok: true, hostname: data.hostname };
}
