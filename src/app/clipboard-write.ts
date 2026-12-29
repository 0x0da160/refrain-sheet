// SPDX-License-Identifier: MIT
/**
 * Put text on the system clipboard, with its formatting as HTML beside it when
 * it has some.
 *
 * The browser's copy command is asked first: it hands the HTML over exactly as
 * it is given, in every browser and on a page opened from a file. The async
 * Clipboard API, for a browser where the command does nothing with no text
 * selected, may drop styles that only a spreadsheet reads.
 */

/** Run the browser's copy command and fill the clipboard from its event; false when it did not run. */
function writeByCommand(dom: Document, text: string, html: string | null): boolean {
  if (typeof dom.execCommand !== 'function') {
    return false;
  }
  let written = false;
  const fill = (event: ClipboardEvent): void => {
    if (!event.clipboardData) {
      return;
    }
    // Before the app's own copy, which would put the selected cells or text there.
    event.stopImmediatePropagation();
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    if (html !== null) {
      event.clipboardData.setData('text/html', html);
    }
    written = true;
  };
  dom.addEventListener('copy', fill, true);
  try {
    return dom.execCommand('copy') && written;
  } finally {
    dom.removeEventListener('copy', fill, true);
  }
}

/** Rejects when the browser allows no write to the clipboard. Call it while the user's press still counts. */
export async function writeClipboard(dom: Document, text: string, html: string | null = null): Promise<void> {
  if (writeByCommand(dom, text, html)) {
    return;
  }
  if (html === null || typeof ClipboardItem === 'undefined') {
    await navigator.clipboard.writeText(text);
    return;
  }
  const part = (type: string, value: string): Blob => new Blob([value], { type });
  await navigator.clipboard.write([
    new ClipboardItem({ 'text/plain': part('text/plain', text), 'text/html': part('text/html', html) }),
  ]);
}
