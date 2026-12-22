// SPDX-License-Identifier: MIT
// Passive check of the deployed sites: what the hosting adds, or fails to add,
// around the files this repository builds. A few ordinary GET requests to our
// own two addresses and nothing else: no scanning, no payloads, no other host.
//
//   npm run security:live       run by hand (after a release, and in each audit)
//
// It fails when a guarantee the documentation makes is not true of the live
// site, and lists recommended headers that are missing without failing, since
// those are a hosting setting to decide on. Not in CI: the answer depends on
// the deployed release, not on the commit being tested. Behind a proxy, set
// NODE_USE_ENV_PROXY=1.

import { buildCsp } from '../lib/csp.mjs';

const SITES = [
  { name: 'app', url: 'https://app.refrain-sheet.com/', csp: buildCsp('hosted') },
  { name: 'landing', url: 'https://refrain-sheet.com/' },
];
const failures = [];
const advice = [];

const metaCsp = (html) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/i.exec(html)?.[1];

for (const site of SITES) {
  const require = (ok, message) => (ok ? null : failures.push(`${site.name}: ${message}`));
  const recommend = (ok, message) => (ok ? null : advice.push(`${site.name}: ${message}`));
  const response = await fetch(site.url, { redirect: 'manual' });
  const html = await response.text();
  const header = (name) => response.headers.get(name) ?? '';
  const policies = [header('content-security-policy'), metaCsp(html) ?? ''].join('; ');

  require(response.status === 200, `${site.url} answered ${response.status}`);
  require(header('set-cookie') === '', 'sets a cookie on the first request');
  require(header('x-content-type-options') === 'nosniff', 'X-Content-Type-Options is not nosniff');
  if (site.csp) {
    require(metaCsp(html) ===
      site.csp, "the page's Content-Security-Policy is not the one scripts/lib/csp.mjs builds");
  } else {
    recommend(policies.includes('-src'), 'no Content-Security-Policy');
  }

  const plain = await fetch(site.url.replace('https:', 'http:'), { redirect: 'manual' });
  require([301, 308].includes(plain.status) &&
    (plain.headers.get('location') ?? '').startsWith(
      site.url,
    ), 'http:// does not redirect permanently to https://');

  recommend(
    /max-age=\d{7,}/.test(header('strict-transport-security')),
    'no Strict-Transport-Security of a year or so',
  );
  recommend(
    header('content-security-policy').includes('frame-ancestors') || header('x-frame-options') !== '',
    'may be framed by any site (frame-ancestors works only as a response header)',
  );
  recommend(header('referrer-policy') !== '', 'no Referrer-Policy');
  recommend(header('permissions-policy') !== '', 'no Permissions-Policy');
}

for (const message of advice) console.warn(`security-live: recommended: ${message}`);
for (const message of failures) console.error(`security-live: FAIL: ${message}`);
if (failures.length > 0) process.exit(1);
console.warn(
  `security-live: ok: ${SITES.map((site) => site.url).join(' and ')} keep every required guarantee`,
);
