/**
 * Small static blocklist of common disposable / throwaway email domains.
 * Exact domain match (case-insensitive) after normalizing the address.
 */
const DISPOSABLE = new Set(
  [
    'mailinator.com',
    'guerrillamail.com',
    'guerrillamail.net',
    'guerrillamail.org',
    'sharklasers.com',
    'grr.la',
    'guerrillamailblock.com',
    'pokemail.net',
    'spam4.me',
    'yopmail.com',
    'yopmail.fr',
    'cool.fr.nf',
    'jetable.org',
    'trashmail.com',
    'trashmail.me',
    'trashmail.net',
    'temp-mail.org',
    'tempmail.com',
    'tempmailo.com',
    'tempmailaddress.com',
    '10minutemail.com',
    '10minutemail.net',
    'minutemail.com',
    'throwawaymail.com',
    'getnada.com',
    'emailondeck.com',
    'fakeinbox.com',
    'maildrop.cc',
    'dispostable.com',
    'mailcatch.com',
    'mailnesia.com',
    'mozmail.com',
    'inboxalias.com',
    'tempail.com',
    'discard.email',
    'discardmail.com',
    'mailnull.com',
    'spamgourmet.com',
    'mailscrap.com',
    'tempinbox.com',
    'mytemp.email',
    'tmpmail.org',
    'tmpmail.net',
    'emailtemporanea.com',
    'emailtemporanea.net',
    'throwawayemailaddress.com',
    'getairmail.com',
    'mohmal.com',
    'burnermail.io',
    'mailforspam.com',
    'spamfree24.org',
    'trash-mail.com',
  ].map((d) => d.toLowerCase())
);

export function emailDomain(email) {
  const at = String(email || '')
    .trim()
    .toLowerCase()
    .lastIndexOf('@');
  if (at < 0) return '';
  return String(email)
    .trim()
    .toLowerCase()
    .slice(at + 1);
}

export function isDisposableEmail(email) {
  const domain = emailDomain(email);
  if (!domain) return true;
  if (DISPOSABLE.has(domain)) return true;
  // Block obvious subdomains of listed domains (e.g. a.mailinator.com)
  for (const blocked of DISPOSABLE) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}
