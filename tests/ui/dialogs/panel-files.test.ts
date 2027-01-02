// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Which file a side panel belongs to, and what closing a file closes (design system D-118). */
import { beforeEach, expect, it } from 'vitest';
import {
  claimForFile,
  closePanelsOfClosedFiles,
  setPanelCloser,
  setPanelFileSource,
} from '../../../src/ui/dialogs/panel-files';

const a = { name: 'a.csv' };
const b = { name: 'b.csv' };
let front: object | null = null;
let files: object[] = [];

/** A panel opened on the file in front. */
function open(key: string, isFollowing = false): HTMLElement {
  const panel = document.createElement('div');
  panel.dataset.panelKey = key;
  document.body.append(panel);
  setPanelCloser(panel, () => panel.remove());
  claimForFile(panel, isFollowing);
  return panel;
}

/** Puts `file` in front, with `open` the files that are left. */
function show(file: object | null, open: object[] = files): void {
  front = file;
  files = open;
  closePanelsOfClosedFiles((candidate) => files.includes(candidate));
}

beforeEach(() => {
  document.body.textContent = '';
  files = [a, b];
  front = a;
  setPanelFileSource(() => front);
});

it('closes the panels of the file that was closed, and no others', () => {
  const ofA = open('filter');
  const help = open('help.functions');
  show(b);
  const ofB = open('sort');
  show(b, [b]);
  expect([ofA, ofB, help].map((panel) => panel.isConnected)).toEqual([false, true, true]);
  show(null, []);
  expect([ofB, help].map((panel) => panel.isConnected)).toEqual([false, true]);
});

it('keeps a panel that shows the file in front when its own is closed behind it', () => {
  const comments = open('comments', true);
  show(b);
  show(b, [b]);
  expect(comments.isConnected).toBe(true);
  show(null, []);
  expect(comments.isConnected).toBe(false);
});

it('closes that panel with its file in front', () => {
  const comments = open('comments', true);
  show(b, [b]);
  expect(comments.isConnected).toBe(false);
});
