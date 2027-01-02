// SPDX-License-Identifier: MIT
/**
 * Which file each side panel belongs to, so that closing a file closes its
 * panels and leaves those of the other files (design system D-118). A panel
 * belongs to the file in front when it opens. One that shows whichever file is
 * in front (Comments, Find, Check File) moves on with the person: when its own
 * file is closed behind another, it stays for the one they are looking at.
 */

interface Ownership {
  file: object;
  /** Shows whichever file is in front, rather than only the one it was opened on. */
  isFollowing: boolean;
}

/** About the app itself, or a part of a sheet's own view that goes with it. */
const NO_FILE = /^(help|customize|preview)\b/;

const closers = new WeakMap<HTMLElement, () => void>();
const owned = new Map<HTMLElement, Ownership>();
let fileInFront: () => object | null = () => null;
let lastInFront: object | null = null;

/** Tells the panels which file is in front. */
export function setPanelFileSource(source: () => object | null): void {
  fileInFront = source;
  lastInFront = source();
}

/** What closes `panel`: the same as its own close button. */
export function setPanelCloser(panel: HTMLElement, close: () => void): void {
  closers.set(panel, close);
}

/** Remembers the file `panel` opens on. */
export function claimForFile(panel: HTMLElement, isFollowing: boolean): void {
  const file = NO_FILE.test(panel.dataset.panelKey ?? '') ? null : fileInFront();
  if (file) {
    owned.set(panel, { file, isFollowing });
  } else {
    owned.delete(panel);
  }
}

/** After a file was opened, closed or put in front: closes the panels of the ones `isOpen` says are gone. */
export function closePanelsOfClosedFiles(isOpen: (file: object) => boolean): void {
  const front = fileInFront();
  const isSameInFront = front !== null && front === lastInFront;
  lastInFront = front;
  for (const [panel, { file, isFollowing }] of [...owned]) {
    if (!panel.isConnected || panel.hidden) {
      owned.delete(panel);
    } else if (!isOpen(file)) {
      if (isFollowing && isSameInFront) {
        owned.set(panel, { file: front, isFollowing });
      } else {
        owned.delete(panel);
        closers.get(panel)?.();
      }
    }
  }
}
