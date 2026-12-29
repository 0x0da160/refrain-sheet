// SPDX-License-Identifier: MIT
/**
 * Insert > Link… in the formatted Markdown editor (`visual.ts`): the selected
 * text is kept while its address is typed in a popover, which takes the
 * keyboard, and then linked.
 */
import { linkAround, setLinkOver } from './visual-marks';

export class LinkTool {
  /** The selection the link is for, and the block it is in. */
  private target: { root: HTMLElement; range: Range } | null = null;

  /**
   * Remember `range`, in the block `root`, and say what it links to now: the
   * address, or an empty string when it is no link. Null, and nothing
   * remembered, when there is no text to link.
   */
  begin(root: HTMLElement | null, range: Range | null): string | null {
    this.target = null;
    if (!root || !range) {
      return null;
    }
    this.target = { root, range: range.cloneRange() };
    return linkAround(range.startContainer, root)?.getAttribute('href') ?? '';
  }

  /**
   * Link the remembered selection to `href` (an empty one takes its link off),
   * or with null, only put the selection back. The caret ends up after the
   * link. Returns the block that changed, or null.
   */
  end(href: string | null): HTMLElement | null {
    const target = this.target;
    this.target = null;
    if (!target?.root.isConnected || !target.root.contains(target.range.commonAncestorContainer)) {
      return null;
    }
    const { root, range } = target;
    const selection = document.getSelection();
    const select = (next: Range): void => {
      selection?.removeAllRanges();
      selection?.addRange(next);
    };
    const editable = root.isContentEditable
      ? root
      : root.querySelector<HTMLElement>('[contenteditable="true"]');
    (editable ?? root).focus({ preventScroll: true });
    if (href === null) {
      select(range);
      return null;
    }
    const link = setLinkOver(root, range, href);
    if (link) {
      const after = document.createRange();
      after.setStartAfter(link);
      after.collapse(true);
      select(after);
    }
    return root;
  }
}
