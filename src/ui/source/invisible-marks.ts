// SPDX-License-Identifier: MIT
/**
 * Marks the invisible characters of the code editor's text (View > Show
 * Invisible Characters), on the screen only: the text itself, and what is
 * copied or saved, never changes. A blank keeps its width and gets a mark
 * drawn over it; a character that shows as nothing gives way to its name.
 */
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  Decoration,
  type EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { t } from '../../app/i18n';
import {
  codePointLabel,
  invisibleLabel,
  invisiblesIn,
  type InvisibleKind,
} from '../../core/source/invisibles';
import { el } from '../dom';

const BLANKS: Record<Exclude<InvisibleKind, 'other'>, Decoration> = {
  tab: Decoration.mark({ class: 'blank-mark is-tab' }),
  fullwidth: Decoration.mark({ class: 'blank-mark is-fullwidth' }),
  trailing: Decoration.mark({ class: 'blank-mark is-trailing' }),
};

/** The name in place of a character that shows as nothing. */
class InvisibleName extends WidgetType {
  constructor(private readonly char: string) {
    super();
  }

  override eq(other: InvisibleName): boolean {
    return other.char === this.char;
  }

  override toDOM(): HTMLElement {
    return el('span', {
      className: 'invisible-name',
      text: invisibleLabel(this.char),
      attrs: { role: 'img', 'aria-label': t('invisibles.character', { code: codePointLabel(this.char) }) },
    });
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

function draw(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const marks = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let start = from; start <= to;) {
      const line = doc.lineAt(start);
      const end = Math.min(line.to, to);
      const text = doc.sliceString(start, end);
      for (const { from: at, kind } of invisiblesIn(text, end === line.to)) {
        const mark =
          kind === 'other' ? Decoration.replace({ widget: new InvisibleName(text[at]) }) : BLANKS[kind];
        marks.add(start + at, start + at + 1, mark);
      }
      start = line.to + 1;
    }
  }
  return marks.finish();
}

export const invisibleMarks: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = draw(view);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = draw(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
