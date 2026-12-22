// SPDX-License-Identifier: MIT
// Passive check of the deployed sites: what the hosting adds, or fails to add,
// around the files this repository builds. A few ordinary GET requests to our
// own two addresses and nothing else: no scanning, no payloads, no other host.
//
//   npm run security:live       run by hand (after a release, and in each audit)
//
// It fails when a guarantee the documentation makes is not true of the live
// site, or when a header of scripts/lib/site-headers.mjs is missing. Not in
// CI: the answer depends on the deployed release, not on the commit being
// tested. Behind a proxy, set NODE_USE_ENV_PROXY=1.

import { buildCsp } from '../lib/csp.mjs';
import { APP_HEADERS, landingHeaders } from '../lib/site-headers.mjs';

/** The landing site's policy also names its inline code by hash, which changes with the pages. */
const withoutHashes = (policy) => policy.replace(/ '(?:sha256-[^']*|unsafe-hashes)'/g, '');

const SITES = [
  {
    name: 'app',
    url: 'https://app.refrain-sheet.com/',
    csp: buildCsp('hosted'),
    headers: APP_HEADERS,
  },
  {
    name: 'landing',
    url: 'https://refrain-sheet.com/',
    headers: landingHeaders({ scripts: [], styles: [] }),
  },
];
const failures = [];

const metaCsp = (html) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/i.exec(html)?.[1];

for (const site of SITES) {
  const require = (ok, message) => (ok ? null : failures.push(`${site.name}: ${message}`));
  const response = await fetch(site.url, { redirect: 'manual' });
  const html = await response.text();
  const header = (name) => response.headers.get(name) ?? '';

  require(response.status === 200, `${site.url} answered ${response.status}`);
  require(header('set-cookie') === '', 'sets a cookie on the first request');
  require(header('x-content-type-options') === 'nosniff', 'X-Content-Type-Options is not nosniff');
  if (site.csp) {
    require(metaCsp(html) ===
      site.csp, "the page's Content-Security-Policy is not the one scripts/lib/csp.mjs builds");
  }
  require(header('referrer-policy') !== '', 'no Referrer-Policy');
  for (const [name, value] of Object.entries(site.headers)) {
    const sent = header(name);
    require(withoutHashes(sent) ===
      value, `${name} is ${sent === '' ? 'missing' : `"${sent}"`}, not "${value}"`);
  }

  const plain = await fetch(site.url.replace('https:', 'http:'), { redirect: 'manual' });
  require([301, 308].includes(plain.status) &&
    (plain.headers.get('location') ?? '').startsWith(
      site.url,
    ), 'http:// does not redirect permanently to https://');
}

for (const message of failures) console.error(`security-live: FAIL: ${message}`);
if (failures.length > 0) process.exit(1);
console.warn(
  `security-live: ok: ${SITES.map((site) => site.url).join(' and ')} keep every required guarantee`,
);
