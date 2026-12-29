// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Text and HTML on the system clipboard (`writeClipboard`), by the copy command or the async Clipboard API. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeClipboard } from '../../src/app/clipboard-write';

/** Let the copy command run as a browser does: it fires `copy`, and is done when a listener took it. */
function allowCopyCommand(): Record<string, string> {
  const written: Record<string, string> = {};
  document.execCommand = vi.fn((command: string) => {
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.assign(event, {
      clipboardData: { setData: (type: string, value: string) => (written[type] = value) },
    });
    document.body.dispatchEvent(event);
    return command === 'copy';
  });
  return written;
}

afterEach(() => {
  delete (document as Partial<Document>).execCommand;
  vi.unstubAllGlobals();
});

describe('writeClipboard', () => {
  it('hands both forms to the copy command, before the app’s own copy', async () => {
    const written = allowCopyCommand();
    const own = vi.fn();
    document.addEventListener('copy', own);
    await writeClipboard(document, 'a\tb', '<table></table>');
    document.removeEventListener('copy', own);
    expect(written).toEqual({ 'text/plain': 'a\tb', 'text/html': '<table></table>' });
    expect(own).not.toHaveBeenCalled();
    // The next copy is the app's own again.
    document.addEventListener('copy', own);
    document.body.dispatchEvent(new Event('copy', { bubbles: true }));
    document.removeEventListener('copy', own);
    expect(own).toHaveBeenCalledTimes(1);
  });

  it('writes text alone when there is no HTML', async () => {
    const written = allowCopyCommand();
    await writeClipboard(document, 'text');
    expect(written).toEqual({ 'text/plain': 'text' });
  });

  it('asks the Clipboard API where the command does nothing', async () => {
    document.execCommand = vi.fn(() => false);
    const writeText = vi.fn(async () => {});
    const write = vi.fn(async (_items: ClipboardItem[]) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText, write } });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly parts: Record<string, Blob>) {}
      },
    );
    await writeClipboard(document, 'text');
    expect(writeText).toHaveBeenCalledWith('text');
    await writeClipboard(document, 'a', '<p>a</p>');
    const [item] = write.mock.calls[0][0] as unknown as Array<{ parts: Record<string, Blob> }>;
    expect(Object.keys(item.parts)).toEqual(['text/plain', 'text/html']);
  });

  it('fails when the browser allows neither', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('no'))) },
    });
    await expect(writeClipboard(document, 'text')).rejects.toThrow('no');
  });
});
