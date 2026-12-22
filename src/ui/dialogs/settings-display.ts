// SPDX-License-Identifier: MIT
/**
 * Settings' Display category: zoom, wrap, font and the grid look at three
 * levels, this browser, this file and this sheet, each winning over the one
 * before it (`src/app/state/view-layers.ts`). A switch picks the level whose
 * pickers show; the file and the sheet are offered only for an RSF file, and
 * the sheet only for a grid sheet.
 *
 * Every picker says which value is used now and which level decides it
 * ("Used now: 150%, this sheet"), so a change at a level that something
 * above it overrides is never a mystery. A picker with nothing chosen at its
 * level reads as the value it falls back to, and where that comes from.
 */
import { t } from '../../app/i18n';
import type { DisplayLevelSettings } from '../../app/settings';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import {
  browserFallback,
  displayLevelFields,
  labelUnset,
  optionText,
  type LevelFields,
} from './display-level-fields';
import { formCheck, formGrid } from './form-layout';
import { helpDetails } from './shared';

type Level = 'browser' | 'file' | 'sheet';

export interface DisplayLevels {
  browser: DisplayLevelSettings;
  /** Null when the active tab is not an RSF file. */
  file: DisplayLevelSettings | null;
  /** Null when the active sheet is not a grid sheet of an RSF file. */
  sheet: DisplayLevelSettings | null;
}

export function displaySettings(current: DisplayLevels): {
  content: Node[];
  read: () => DisplayLevels;
} {
  const fields: Partial<Record<Level, LevelFields>> = {
    browser: displayLevelFields('settings-browser', current.browser),
  };
  if (current.file) fields.file = displayLevelFields('settings-file', current.file);
  if (current.sheet) fields.sheet = displayLevelFields('settings-sheet', current.sheet);
  const levels = (['browser', 'file', 'sheet'] as const).filter((level) => fields[level]);
  const value = (level: Level, key: string): string => fields[level]?.selects.get(key)?.value ?? '';

  // What applies at `level` when it specifies nothing, and from where.
  const below = (level: Level, key: string): { value: string; from: string } => {
    const order = levels.slice(0, levels.indexOf(level)).reverse();
    for (const lower of order) {
      if (value(lower, key) !== '') return { value: value(lower, key), from: lower };
    }
    return { value: browserFallback(key), from: key === 'zoom' || key === 'wrap' ? 'lastUsed' : 'default' };
  };
  const unsetKey = (level: Level, key: string): string => {
    const { from } = below(level, key);
    return from === 'browser'
      ? 'dialog.settings.unsetBrowser'
      : from === 'file'
        ? 'dialog.settings.unsetFile'
        : from === 'lastUsed'
          ? 'dialog.settings.unsetLastUsed'
          : 'dialog.settings.unsetDefault';
  };

  // A line under a picker, shown only when a more specific level overrides
  // it; otherwise the picker itself already shows the value in use.
  const effective = new Map<string, HTMLElement[]>();
  for (const level of levels) {
    for (const [key, select] of fields[level]!.selects) {
      const note = el('p', { className: 'dialog-note form-field-hint settings-effective' });
      (select.closest('.searchable-select') ?? select).after(note);
      effective.set(key, [...(effective.get(key) ?? []), note]);
    }
  }
  const refresh = (): void => {
    for (const level of levels) {
      labelUnset(
        fields[level]!,
        (key) => below(level, key).value,
        (key) => unsetKey(level, key),
      );
    }
    for (const [key, notes] of effective) {
      const decided = [...levels].reverse().find((level) => value(level, key) !== '');
      const text = decided
        ? t('dialog.settings.usedNow', {
            value: optionText(fields[decided]!.selects.get(key)!, value(decided, key)),
            level: t(`dialog.settings.from.${decided}`),
          })
        : '';
      notes.forEach((note, i) => {
        const overridden = decided !== undefined && levels.indexOf(decided) > i;
        note.textContent = overridden ? text : '';
        note.hidden = !overridden;
      });
    }
  };
  for (const level of levels) {
    for (const select of fields[level]!.selects.values()) select.addEventListener('change', refresh);
  }
  refresh();

  // The level switch, and one block of pickers per level.
  const blocks = new Map<Level, HTMLElement>();
  const radios: HTMLInputElement[] = [];
  for (const level of levels) {
    const block = el('div', { className: 'settings-level-block' }, [
      el('p', { className: 'dialog-note settings-level-scope', text: t(`dialog.settings.${level}Level`) }),
      formGrid(fields[level]!.rows.map((row) => (row.classList.add('settings-item'), row))),
    ]);
    if (level === 'file') {
      block.append(el('p', { className: 'dialog-note', text: t('dialog.settings.fileLevelNote') }));
    }
    blocks.set(level, block);
    const radio = el('input', {
      attrs: { type: 'radio', name: 'settings-level', value: level, id: `settings-level-${level}` },
    }) as HTMLInputElement;
    radio.addEventListener('change', () => show(level));
    radios.push(radio);
  }
  const show = (level: Level): void => {
    for (const [key, block] of blocks) block.hidden = key !== level;
    for (const radio of radios) radio.checked = radio.value === level;
  };
  // Open where the sheet is decided, the most specific level there is.
  show(levels[levels.length - 1]);
  const switcher = el(
    'div',
    {
      className: 'settings-levels settings-keep',
      attrs: { role: 'radiogroup', 'aria-label': t('dialog.settings.level') },
    },
    radios.map((radio) => {
      const check = formCheck(radio, t(`dialog.settings.level.${radio.value}`));
      check.classList.add('settings-level');
      return check;
    }),
  );
  const content: Node[] = [
    el('p', { className: 'dialog-note', text: t('dialog.settings.displayOrder') }),
    switcher,
    ...blocks.values(),
  ];
  if (!current.file) {
    content.push(el('p', { className: 'dialog-note', text: t('dialog.settings.levelsNeedRsf') }));
  }
  content.push(helpDetails(tFormatted('dialog.settings.sheetLevelNote')));
  return {
    content,
    read: () => ({
      browser: fields.browser!.read(),
      file: fields.file ? fields.file.read() : null,
      sheet: fields.sheet ? fields.sheet.read() : null,
    }),
  };
}
