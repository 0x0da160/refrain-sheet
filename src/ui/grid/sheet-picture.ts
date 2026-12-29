// SPDX-License-Identifier: MIT
/**
 * The picture behind the cells of a worksheet (`Worksheet.background`), laid
 * side by side from the first cell on. The canvas under the cells has it, and
 * the cells without a fill let it through. What is over other cells, namely the pinned
 * rows and columns and the merged cells, covers them: it draws its own part.
 *
 * All of them take it from one rule: the picture may be several megabytes of
 * text, which a style of each element's own would have the browser read each
 * time. The rule is made through the CSSOM, as the security policy allows no
 * `<style>` element. It yields to those of `src/styles/grid.css` for cells
 * that are selected.
 *
 * A collaborator of the grid (see `./core.ts`): it reaches shared grid state
 * through `this.core`.
 */
import { imageDataUrl } from '../../app/picture-image';
import type { Tab } from '../../app/state';
import { workbookOf } from '../../core/editor-document';
import { imageSize, type SheetImage } from '../../core/workbook/sheet/images';
import type { GridCore } from './core';

/** The class of a grid whose sheet has a picture, and the attribute that tells it from others on the page. */
const CLASS = 'has-picture';
const ATTRIBUTE = 'data-picture';
let grids = 0;

/** A picture that states no size (some SVGs) is drawn at this one, px at 100% zoom. */
const FALLBACK = { width: 240, height: 180 };

export class SheetPicture {
  private readonly id = String((grids += 1));
  private sheet: CSSStyleSheet | null = null;
  private shown: SheetImage | null = null;

  constructor(private readonly core: GridCore) {}

  /** Draw the picture of the active sheet behind the cells that were just drawn, or take it away. */
  draw(tab: Tab): void {
    const { element, canvas, stickyEl, rowsLayer, metrics, state } = this.core;
    const doc = workbookOf(tab.doc);
    const image = doc?.images.get(doc.activeSheet.background ?? '') ?? null;
    if (image !== this.shown) {
      this.shown = image;
      element.classList.toggle(CLASS, image !== null);
      element.setAttribute(ATTRIBUTE, this.id);
      this.setRule(image && this.ruleFor(image));
    }
    if (!image) {
      return;
    }
    const { width, height } = imageSize(image) ?? FALLBACK;
    const zoom = metrics.zoomOf(tab);
    element.style.setProperty('--picture-size', `${width * zoom}px ${height * zoom}px`);
    canvas.style.setProperty('--picture-x', `${metrics.headW(tab)}px`);
    canvas.style.setProperty('--picture-y', `${metrics.headH(tab)}px`);
    const heights = metrics.heightIndex(tab);
    for (const row of [...stickyEl.children, ...rowsLayer.children] as HTMLElement[]) {
      const y = heights.offsetOf(state.sortSlot(tab, Number(row.dataset.row)));
      row.style.setProperty('--picture-y', `${-y}px`);
      for (const cell of row.querySelectorAll<HTMLElement>('.vcell:is(.colpin, .merged)')) {
        cell.style.setProperty('--picture-x', `${-metrics.colOffset(tab, Number(cell.dataset.col))}px`);
      }
    }
  }

  /** Take the rule away with the grid. */
  dispose(): void {
    this.setRule(null);
  }

  private setRule(rule: string | null): void {
    // jsdom, which draws nothing, has no such sheets.
    if (!('adoptedStyleSheets' in document)) {
      return;
    }
    const others = document.adoptedStyleSheets.filter((sheet) => sheet !== this.sheet);
    this.sheet = rule === null ? null : new CSSStyleSheet();
    this.sheet?.replaceSync(rule!);
    document.adoptedStyleSheets = this.sheet ? [...others, this.sheet] : others;
  }

  /** What draws `image`: a veil that keeps the text readable in the dark look is over it. */
  private ruleFor(image: SheetImage): string {
    const grid = `:where([${ATTRIBUTE}='${this.id}'].${CLASS})`;
    const covering = ":where(:not([style*='background-color'])):where(.colpin, .merged)";
    return (
      `${grid} .vgrid-canvas, ${grid} .vgrid-stickyrow:where(:not(.merge-row)), ${grid} .vcell${covering} { ` +
      `background-image: linear-gradient(var(--picture-veil), var(--picture-veil)), url("${imageDataUrl(image)}"); ` +
      'background-position: 0 0, var(--picture-x) var(--picture-y); ' +
      'background-size: auto, var(--picture-size); }'
    );
  }
}
