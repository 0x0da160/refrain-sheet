// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// The IT review page (site/it-review.html) is read by the people who approve
// software at work, and every fact on it is one they can check. These tests
// keep those facts tied to their sources, so the page cannot drift from the
// app unnoticed: the hosts it lists are the hosted build's Content Security
// Policy, the policy it quotes is the offline build's, the verify command is
// the one the release workflow's attestation answers to, and the app labels
// and model sizes it names are the app's own.
// `fs` is declared ambiently in tests/node-shims.d.ts (no @types/node needed).
import { existsSync, readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { GEMMA_MODEL, QWEN_MODEL } from '../../src/app/ai/model';
import { allowedOrigins, buildCsp } from '../../scripts/lib/csp.mjs';

const read = (f: string): string => readFileSync(f, 'utf8');
const page = new DOMParser().parseFromString(read('site/it-review.html'), 'text/html');
const appLocales: Record<string, Record<string, string>> = {
  ja: JSON.parse(read('src/locales/ja.json')),
  en: JSON.parse(read('src/locales/en.json')),
};

// site/i18n.js is a plain build-time module with no type declarations; read
// one value from its source: the JavaScript string literal after the key, in
// the language's own block.
const i18nSource = read('site/i18n.js');
const enStart = i18nSource.indexOf('\n  en: {');
const blocks: Record<string, string> = { ja: i18nSource.slice(0, enStart), en: i18nSource.slice(enStart) };
const copy = (lang: string, key: string): string => {
  const block = blocks[lang];
  const at = block.indexOf(`'${key}':`);
  if (at < 0) throw new Error(`${lang}: no ${key}`);
  let i = at + key.length + 3;
  while (/\s/.test(block[i])) i++;
  const quote = block[i];
  let value = '';
  for (i++; block[i] !== quote; i++) {
    if (block[i] === '\\') {
      i++;
      value += block[i] === 'n' ? '\n' : block[i];
    } else {
      value += block[i];
    }
  }
  return value;
};
const text = (el: Element): string => el.textContent!.replace(/\s+/g, ' ').trim();

describe('the IT review page lists exactly the hosts the web app may reach', () => {
  it('names every origin the hosted Content Security Policy allows, and nothing else', () => {
    const listed = [...page.querySelectorAll('[data-host="csp"]')].map(text).sort();
    const allowed = allowedOrigins('hosted')
      .filter((source) => source.startsWith('https://'))
      .map((source) => source.slice('https://'.length))
      .sort();
    expect(listed).toEqual(allowed);
  });

  it('names the site the app is served from, as the app itself links to it', () => {
    const app = page.querySelector('[data-host="app"]')!;
    expect(text(app)).toBe('app.refrain-sheet.com');
    expect(read('src/ui/dialogs/help-panels.ts')).toContain(
      "const SITE_URL = 'https://app.refrain-sheet.com/';",
    );
  });

  it('quotes the offline build policy word for word', () => {
    expect(text(page.querySelector('[data-csp="offline"]')!)).toBe(buildCsp('offline'));
    expect(buildCsp('offline')).toContain("connect-src 'none'");
  });
});

describe('the IT review page verifies the release the way the release is signed', () => {
  const release = read('.github/workflows/release.yml');
  const command = text(page.querySelector('[data-verify-command]')!);

  it('checks the provenance the release workflow attests, for this repository', () => {
    expect(release).toContain('uses: actions/attest-build-provenance@');
    expect(release).toContain('gh attestation verify ${ZIP_NAME} --repo ${GITHUB_REPOSITORY}');
    expect(command).toMatch(/^gh attestation verify refrain-sheet-v\*\.zip --repo 0x0da160\/refrain-sheet /);
    const workflow = /--signer-workflow 0x0da160\/refrain-sheet\/(\S+)$/.exec(command)![1];
    expect(workflow).toBe('.github/workflows/release.yml');
    expect(existsSync(workflow)).toBe(true);
  });

  it('checks the checksum file the release publishes next to the ZIP', () => {
    expect(release).toContain('ZIP_NAME="refrain-sheet-v${VERSION}-${SHORT_HASH}.zip"');
    expect(release).toContain('sha256sum "${ZIP_NAME}" > "${ZIP_NAME}.sha256"');
    expect(text(page.body)).toContain('sha256sum -c refrain-sheet-v*.zip.sha256');
  });
});

describe('the IT review page names what the app shows, in its own words', () => {
  // [page copy key, app string key] — the app label the copy quotes, without
  // a trailing "…" or a "({size} MB)" placeholder.
  const quoted: [string, string][] = [
    ['review.network.googleWhen', 'menu.file'],
    ['review.network.googleWhen', 'menu.file.drive'],
    ['review.network.googleWhen', 'menu.file.drive.open'],
    ['review.network.googleWhen', 'menu.file.drive.save'],
    ['review.network.hfWhen', 'menu.view'],
    ['review.network.hfWhen', 'menu.view.aiAssistant'],
    ['review.network.hfWhen', 'aiAssistant.download'],
    ['review.network.links', 'menu.help'],
    ['review.network.links', 'menu.help.about'],
    ['review.data.history', 'menu.file.document'],
    ['review.data.history', 'menu.sheet.clearVersionHistory'],
    ['review.data.clear', 'dialog.recentFiles.clear'],
    ['review.data.clear', 'aiAssistant.deleteModel'],
    ['review.update.offline.p2', 'menu.help.about'],
    ['review.update.hosted.p2', 'update.ready'],
    ['review.update.hosted.p2', 'update.reload'],
  ];

  it.each(['ja', 'en'])('%s: every quoted label is the app string', (lang) => {
    for (const [key, appKey] of quoted) {
      const label = appLocales[lang][appKey].replace(/\s*[（(]\{size\} MB[)）]$/, '').replace(/…$/, '');
      expect(copy(lang, key), `${key} quotes ${appKey}`).toContain(label);
    }
  });

  it.each([
    ['ja', '約'],
    ['en', 'about '],
  ])('%s: the AI model sizes and licenses are the ones the panel shows', (lang, about) => {
    for (const model of [GEMMA_MODEL, QWEN_MODEL]) {
      expect(copy(lang, 'review.network.hfWhat')).toContain(`${about}${model.approxSizeMb} MB`);
    }
    expect(copy(lang, 'review.license.p4')).toContain(GEMMA_MODEL.license);
    expect(copy(lang, 'review.license.p4')).toContain(QWEN_MODEL.license);
  });
});
