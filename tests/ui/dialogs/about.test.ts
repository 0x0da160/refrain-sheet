// SPDX-License-Identifier: MIT
/**
 * The About panel's offline/network-behavior claim must not be an
 * unconditional "runs fully offline; no data ever leaves this page" — that
 * is only true for the offline HTML build. The hosted build
 * (app.refrain-sheet.com) offers opt-in Google Drive sync, so its copy
 * must describe that instead (#520).
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { shimDialogElement } from '../../support/dialog-shim';

beforeEach(async () => {
  setLocale('en');
  shimDialogElement();
  // The modules a test imports from here on are new ones, with no texts yet.
  vi.resetModules();
  await (await import('../../../src/app/i18n')).loadCatalogs();
});

afterEach(() => {
  setLocale(getLocale());
  document.querySelectorAll('dialog, .side-panel').forEach((d) => d.remove());
});

describe('About panel: offline build', () => {
  it('keeps the unconditional offline / no-data-leaves-the-page claim', async () => {
    const { Dialogs } = await import('../../../src/ui/dialogs');
    void new Dialogs().showAbout();
    const dialog = document.querySelector('.side-panel')!;
    const paragraphs = Array.from(dialog.querySelectorAll('.dialog-body p')).map((p) => p.textContent);
    expect(paragraphs).toContain(t('dialog.about.body'));
    expect(paragraphs).not.toContain(t('dialog.about.bodyHosted'));
  });
});

describe('About panel: hosted build (Drive sync configured)', () => {
  it('describes optional Google Drive sync instead of an unconditional offline claim', async () => {
    vi.doMock('../../../src/app/drive/config', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../../../src/app/drive/config')>();
      return { ...actual, driveConfigured: () => true };
    });
    const { Dialogs } = await import('../../../src/ui/dialogs');
    void new Dialogs().showAbout();
    const dialog = document.querySelector('.side-panel')!;
    const paragraphs = Array.from(dialog.querySelectorAll('.dialog-body p')).map((p) => p.textContent);
    expect(paragraphs).toContain(t('dialog.about.bodyHosted'));
    expect(paragraphs).not.toContain(t('dialog.about.body'));
    vi.doUnmock('../../../src/app/drive/config');
  });
});
