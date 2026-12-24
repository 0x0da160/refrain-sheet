// SPDX-License-Identifier: MIT
/**
 * Insert > Cell Link > Set Link…: where the active cell's link leads, in a
 * popover (design system D-53). Two kinds: an address on the web or for
 * mail, and cells of this file. An address a press would not follow is not
 * taken (`typedAddress`); a file can hold others, and one of those stays as
 * it is until its text is changed.
 */
import { columnLabel } from '../core/formula';
import { linkPlace, placeCells, placeTarget, typedAddress } from '../core/link-target';
import { type LinkGoal, MAX_LINK_TARGET, MAX_LINK_TIP } from '../core/workbook/sheet-links';
import { t } from '../app/i18n';
import type { LinkDialogInput, LinkDialogResult } from '../app/ui-port';
import { openFormPopover, popoverPlacement } from './anchored-popover';
import { textButton } from './components/button';
import { formField, formFieldWithStatus, formSegments } from './dialogs/form-layout';
import { atStart, submitOnEnter } from './dialogs/shared';
import { el, focusOnOpen } from './dom';

type Kind = 'address' | 'place';

/** A one-line field, and what is wrong with its text once the link is asked for. */
class CheckedField {
  readonly input: HTMLInputElement;
  readonly field: HTMLElement;
  private readonly status = el('p', { className: 'dialog-error', attrs: { role: 'alert' } });

  constructor(label: string, hint: string, value: string, attrs: Record<string, string>) {
    this.input = el('input', {
      attrs: { type: 'text', autocomplete: 'off', spellcheck: 'false', ...attrs },
    }) as HTMLInputElement;
    this.input.value = value;
    this.input.addEventListener('input', () => this.say(''));
    this.field = formFieldWithStatus(label, this.input, this.status, hint);
    this.say('');
  }

  say(problem: string): void {
    this.status.textContent = problem;
    this.status.hidden = problem === '';
    this.input.setAttribute('aria-invalid', String(problem !== ''));
    if (problem !== '') this.input.focus();
  }
}

export function chooseLink(input: LinkDialogInput): Promise<LinkDialogResult | null> {
  const { link, sheets } = input;
  const place = link && linkPlace(link.target);
  let kind: Kind = place ? 'place' : 'address';

  return openFormPopover<LinkDialogResult>({
    placement: popoverPlacement(),
    title: t('dialog.link.title', { cell: input.cellLabel }),
    className: 'link-popover',
    build: (body, buttons, done) => {
      const address = new CheckedField(
        t('dialog.link.address'),
        t('dialog.link.addressHint'),
        place ? '' : (link?.target ?? input.suggested),
        { inputmode: 'url', maxlength: String(MAX_LINK_TARGET), placeholder: 'https://' },
      );
      const sheet = el(
        'select',
        {},
        sheets.map(({ name }) => el('option', { text: name, attrs: { value: name } })),
      ) as HTMLSelectElement;
      const named = (name: string) => sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
      sheet.value = (named(place?.sheet ?? input.sheet) ?? named(input.sheet) ?? sheets[0]).name;
      const cells = new CheckedField(
        t('dialog.link.cells'),
        t('dialog.link.cellsHint'),
        place ? placeCells(place.range) : '',
        { autocapitalize: 'characters' },
      );
      sheet.addEventListener('change', () => cells.say(''));
      const tip = el('input', {
        attrs: { type: 'text', autocomplete: 'off', maxlength: String(MAX_LINK_TIP) },
      }) as HTMLInputElement;
      tip.value = link?.tip ?? '';

      const targets: Record<Kind, () => string | null> = {
        address: () => {
          const text = address.input.value.trim();
          const target = link && text === link.target ? text : typedAddress(text);
          if (target === null) address.say(t('dialog.link.addressError'));
          return target;
        },
        place: () => {
          const range = linkPlace(`#${cells.input.value.trim()}`);
          if (!range || range.sheet !== null) {
            cells.say(t('goToCell.error.invalid'));
            return null;
          }
          const { rows, cols } = named(sheet.value)!;
          if (range.range.top >= rows || range.range.left >= cols) {
            cells.say(t('goToCell.error.outOfBounds', { rows, cols: columnLabel(cols - 1) }));
            return null;
          }
          return placeTarget(sheet.value, range.range);
        },
      };
      const apply = (): void => {
        const target = targets[kind]();
        if (target !== null) {
          const note = tip.value.trim();
          const goal: LinkGoal = note === '' ? { target } : { target, tip: note };
          done({ action: 'set', goal });
        }
      };
      for (const field of [address.input, cells.input, tip]) submitOnEnter(field, apply);

      const parts: Record<Kind, HTMLElement[]> = {
        address: [address.field],
        place: [formField(t('dialog.link.sheet'), sheet), cells.field],
      };
      const show = (chosen: Kind): void => {
        kind = chosen;
        for (const [of, fields] of Object.entries(parts)) {
          for (const field of fields) field.hidden = of !== kind;
        }
      };
      body.append(
        formSegments<Kind>(
          t('dialog.link.kind'),
          'link-kind',
          [
            ['address', t('dialog.link.kind.address')],
            ['place', t('dialog.link.kind.place')],
          ],
          kind,
          show,
        ),
        ...parts.address,
        ...parts.place,
        formField(t('dialog.link.tip'), tip),
      );
      show(kind);
      if (link) {
        const remove = (): void => done({ action: 'remove' });
        buttons.append(atStart(textButton({ label: t('dialog.link.remove'), onClick: remove })));
      }
      buttons.append(textButton({ label: t('dialog.link.apply'), primary: true, onClick: apply }));
      const first = place ? cells.input : address.input;
      queueMicrotask(() => {
        if (focusOnOpen(body, first)) first.select();
      });
    },
  });
}
