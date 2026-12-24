// SPDX-License-Identifier: MIT
// The response headers of the two public sites, as Cloudflare Pages reads them
// from a `_headers` file at the root of each deployed folder. A page opened as
// a file has no headers: nothing here reaches the offline build.
//
//   app      vite.config.ts writes dist-hosted/_headers; scripts/check/dist.mjs
//            compares it with this file
//   landing  scripts/build/landing.mjs writes landing/_headers
//
// `npm run security:live` checks that the deployed sites send them. Pages adds
// `X-Content-Type-Options: nosniff` and a Referrer-Policy by itself.

import { createHash } from 'node:crypto';

/** @typedef {Readonly<Record<string, string>>} Headers */

export const HEADERS_FILE = '_headers';

/** Device features no page of ours asks for. A script that got in could not ask either. */
const UNUSED_FEATURES = [
  'accelerometer',
  'camera',
  'display-capture',
  'geolocation',
  'gyroscope',
  'hid',
  'magnetometer',
  'microphone',
  'midi',
  'payment',
  'serial',
  'usb',
];

/** @type {Readonly<Record<string, string>>} */
const EVERY_SITE = {
  // A year of HTTPS only, once a browser has been here. Without includeSubDomains
  // each site speaks for its own address alone.
  'Strict-Transport-Security': 'max-age=31536000',
  // For browsers that do not know frame-ancestors (in the policies below).
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': UNUSED_FEATURES.map((feature) => `${feature}=()`).join(', '),
};

/**
 * The app. Its page carries the whole policy in a meta element
 * (scripts/lib/csp.mjs), where frame-ancestors would have no effect.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const APP_HEADERS = { ...EVERY_SITE, 'Content-Security-Policy': "frame-ancestors 'none'" };

/** What Google Analytics needs, which site/consent.js loads after the visitor accepts it. */
const ANALYTICS = {
  script: ['https://www.googletagmanager.com'],
  image: ['https://www.googletagmanager.com', 'https://*.google-analytics.com'],
  connect: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.google.com'],
};

/** @param {string} text */
const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/**
 * The landing site, whose pages hold `scripts` and `styles` inline: the texts
 * of their script elements and style attributes. No other inline code runs.
 *
 * @param {{ scripts: Iterable<string>, styles: Iterable<string> }} inline
 * @returns {Record<string, string>}
 */
export function landingHeaders({ scripts, styles }) {
  /** @param {Iterable<string>} texts */
  const hashes = (texts) => [...new Set(texts)].map(sha256).sort();
  const styleHashes = hashes(styles);
  /** @type {Array<[string, string[]]>} */
  const directives = [
    ['default-src', ["'none'"]],
    ['script-src', ["'self'", ...hashes(scripts), ...ANALYTICS.script]],
    // 'unsafe-hashes' lets a hash stand for a style attribute; it allows no other.
    ['style-src', ["'self'", ...(styleHashes.length > 0 ? ["'unsafe-hashes'", ...styleHashes] : [])]],
    ['img-src', ["'self'", ...ANALYTICS.image]],
    ['connect-src', ANALYTICS.connect],
    ['base-uri', ["'none'"]],
    ['form-action', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
  ];
  return {
    ...EVERY_SITE,
    'Content-Security-Policy': directives.map(([name, sources]) => [name, ...sources].join(' ')).join('; '),
  };
}

/** Pages reads no longer line. */
const MAX_LINE = 2000;

/**
 * A `_headers` file: for each address pattern, the headers of what matches it.
 *
 * @param {Array<[string, Readonly<Record<string, string>>]>} rules
 * @returns {string}
 */
export function headersFile(rules) {
  const lines = rules.map(([pattern, headers]) => [
    pattern,
    ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  ]);
  const long = lines.flat().find((line) => line.length > MAX_LINE);
  if (long) {
    throw new Error(`a line of ${HEADERS_FILE} is over ${MAX_LINE} characters: ${long.slice(0, 80)}…`);
  }
  return `${lines.map((rule) => rule.join('\n')).join('\n\n')}\n`;
}

/**
 * The headers a `_headers` file gives every address, for a local server that
 * stands in for Pages.
 *
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function headersForEveryAddress(text) {
  const rule = text.split('\n\n').find((block) => block.startsWith('/*\n')) ?? '';
  return Object.fromEntries(
    [...rule.matchAll(/^ {2}([^:\n]+): (.*)$/gm)].map(([, name, value]) => [name, value]),
  );
}
