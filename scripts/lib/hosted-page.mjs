// SPDX-License-Identifier: MIT
// What a search result shows for the hosted app (app.refrain-sheet.com).
//
// index.html carries one English title and no description, which is right for
// the offline build: it is opened from a folder, never found through search,
// and its output must not change. The hosted page is found through search, and
// with only that title its results did not say what the tool is. So
// `vite build --mode hosted` (vite.config.ts) swaps in the title below and adds
// the description; every other build leaves index.html as it is.
//
// Most of the people the app is written for search in Japanese, so both lead
// in Japanese and end with English for everyone else. The claims follow the
// landing page's own description (site/i18n.js, meta.desc).

export const HOSTED_TITLE = 'Refrain Sheet — CSVを壊さず編集できる表計算アプリ | Free CSV editor';

export const HOSTED_DESCRIPTION =
  'CSVを壊さず編集できる無料の表計算アプリ。先頭ゼロ・文字コード（Shift_JISなど）・改行コードを変えずに編集でき、インストールもログインも不要です。' +
  ' A free CSV editor and spreadsheet that runs in your browser, keeping leading zeros, encoding and line endings. No install, no sign-in.';

/** Escape text for an HTML element body or a double-quoted attribute value. */
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Give the hosted page its search title and description.
 *
 * @param {string} html index.html as Vite hands it to transformIndexHtml
 * @returns {string} the same page with HOSTED_TITLE and HOSTED_DESCRIPTION
 */
export function applyHostedPageMetadata(html) {
  const titles = html.match(/<title>[^<]*<\/title>/g) ?? [];
  if (titles.length !== 1) {
    throw new Error(
      `index.html must have exactly one <title> for the hosted page to replace (found ${titles.length})`,
    );
  }
  if (/<meta\s+name="description"/.test(html)) {
    throw new Error('index.html already has a description; the hosted build adds its own');
  }
  return html.replace(
    titles[0],
    `<title>${escapeHtml(HOSTED_TITLE)}</title>\n    <meta name="description" content="${escapeHtml(HOSTED_DESCRIPTION)}" />`,
  );
}
