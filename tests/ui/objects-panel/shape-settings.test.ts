// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The settings of a selected shape or line: its figure, its handles, its heads and its text. */
import { beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { RsfDocument } from '../../../src/core/rsf/document';
import { LINE_FORMS, SHAPE_GROUPS } from '../../../src/core/workbook/shape';
import type { SheetObject } from '../../../src/core/workbook/sheet/objects';
import { Grid } from '../../../src/ui/grid';
import { ObjectsPanel } from '../../../src/ui/objects-panel';

/** The panel with the settings of one object. */
function open(own: Partial<SheetObject>) {
  const state = new AppState();
  const commands = new Commands(state, {} as UiPort, document);
  const grid = new Grid(state, commands);
  const doc = RsfDocument.empty('t.rsf', 6, 4);
  doc.setObjectsOn(undefined, [
    { id: 'o1', name: 'Box', kind: 'rect', row: 1, col: 1, dx: 0, dy: 0, width: 100, height: 50, ...own },
  ]);
  const tab = state.addTab('t.rsf', doc, null);
  const panel = new ObjectsPanel(state, commands, grid);
  document.body.append(grid.element, panel.element);
  state.subscribe(() => panel.render());
  state.objectSelection.select(tab, ['o1']);
  const field = <T extends HTMLElement = HTMLSelectElement>(key: string): T | null => {
    const own = panel.element.querySelector<T>(`[data-focus-key="${key}"]`);
    // A long list has a button in front of it that searches in it.
    return own?.tagName === 'BUTTON' ? (own.parentElement!.querySelector<T>('select') ?? own) : own;
  };
  const set = async (key: string, value: string | boolean): Promise<void> => {
    const box = field<HTMLInputElement | HTMLSelectElement>(key)!;
    if (typeof value === 'boolean') {
      (box as HTMLInputElement).checked = value;
    } else {
      box.value = value;
      expect(box.value).toBe(value);
    }
    box.dispatchEvent(new Event('change'));
    // The panel is drawn again after the change is done with.
    await new Promise((done) => setTimeout(done));
  };
  return { doc, state, tab, panel, field, set, object: () => doc.objects[0] };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('the settings of every object', () => {
  it('have what is said of it for those who do not see it', async () => {
    const { field, set, object, state, tab } = open({ alt: 'A box' });
    expect(field<HTMLTextAreaElement>('alt')!.value).toBe('A box');
    await set('alt', 'A red box\nwith a text');
    expect(object().alt).toBe('A red box\nwith a text');
    await set('alt', '  ');
    expect('alt' in object()).toBe(false);
    state.undo(tab);
    expect(object().alt).toBe('A red box\nwith a text');
  });
});

describe('the settings of a shape', () => {
  it('offers every figure by its name, in groups', () => {
    const { field } = open({});
    const box = field('shape')!;
    expect(box.value).toBe('rect');
    expect(box.querySelectorAll('optgroup')).toHaveLength(SHAPE_GROUPS.length);
    const values = [...box.options].map((option) => option.value);
    const all = SHAPE_GROUPS.flatMap(({ forms }): string[] => forms);
    expect(new Set(values)).toEqual(new Set(['rect', 'ellipse', ...all]));
    const names = [...box.options].map((option) => option.textContent);
    // None of them is a key without a text, and no two are named alike.
    expect(names.some((name) => !name || name.startsWith('shape.'))).toBe(false);
    expect(new Set(names).size).toBe(names.length);
  });

  it('changes the figure, with its handles where they usually are, and can be undone', async () => {
    const { set, field, object, state, tab } = open({ shape: 'star5', handles: [1, 2, 3], flipH: true });
    await set('shape', 'rightArrow');
    expect(object()).toMatchObject({ kind: 'rect', shape: 'rightArrow', flipH: true });
    expect(object()).not.toHaveProperty('handles');
    expect(field<HTMLInputElement>('handle:0')!.value).toBe('50');
    await set('handle:1', '20.5');
    expect(object().handles).toEqual([50_000, 20_500]);
    state.undo(tab);
    expect(object()).not.toHaveProperty('handles');
    await set('shape', 'ellipse');
    expect(object().kind).toBe('ellipse');
    for (const key of ['shape', 'flipH']) {
      expect(object()).not.toHaveProperty(key);
    }
    expect(field('flipH')).toBeNull();
  });

  it('shows an angle in degrees, and takes no number that is none', async () => {
    const { set, field, object } = open({ shape: 'pie' });
    expect(field<HTMLInputElement>('handle:1')!.value).toBe('270');
    await set('handle:1', '90');
    expect(object().handles).toEqual([0, 5_400_000]);
    await set('handle:1', '');
    expect(object().handles).toEqual([0, 5_400_000]);
  });

  it('keeps a figure drawn by hand until another is chosen', async () => {
    const { set, field, object } = open({ outline: [{ d: 'M0 0L1 1' }] });
    expect(field('shape')!.value).toBe('free');
    await set('fill:none', true);
    expect(object().outline).toHaveLength(1);
    await set('shape', 'cloud');
    expect(object()).not.toHaveProperty('outline');
    expect([...field('shape')!.options].map(({ value }) => value)).not.toContain('free');
  });

  it('puts one color in the place of a gradient', async () => {
    const stops = [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#0000ff' },
    ];
    const { set, object } = open({ fill: '#ff0000', fillGradient: { angle: 0, stops } });
    await set('stroke:none', true);
    expect(object().fillGradient).toBeDefined();
    await set('fill:none', true);
    expect(object()).toMatchObject({ fill: 'none', stroke: 'none' });
    expect(object()).not.toHaveProperty('fillGradient');
  });

  it('sets the looks of the text', async () => {
    const { set, object } = open({ text: 'words' });
    await set('underline', true);
    await set('strike', true);
    await set('textDirection', 'vertical');
    expect(object()).toMatchObject({ underline: true, strike: true, textDirection: 'vertical' });
    await set('underline', false);
    await set('textDirection', 'across');
    expect(object()).not.toHaveProperty('underline');
    expect(object()).not.toHaveProperty('textDirection');
  });

  it('is called after the figure', () => {
    const title = (own: Partial<SheetObject>): string | null =>
      open(own).panel.element.getAttribute('aria-label');
    expect(title({})).toBe('Rectangle Settings');
    expect(title({ shape: 'cloud' })).toBe('Cloud Settings');
    expect(title({ outline: [{ d: 'M0 0L1 1L0 1Z' }] })).toBe('Freely Drawn Shape Settings');
  });

  it('keeps the looks of parts of the text, but for one that is set for all of it', async () => {
    const runs = [{ text: 'one ' }, { text: 'two', bold: true, textColor: '#ff0000' }];
    const { set, object } = open({ text: 'one two', runs });
    await set('text', 'one twenty');
    expect(object().runs).toEqual([{ text: 'one ' }, { text: 'twenty', bold: true, textColor: '#ff0000' }]);
    await set('bold', true);
    expect(object()).toMatchObject({ bold: true, runs: [{ text: 'one ' }, { text: 'twenty' }] });
    expect(object().runs![1]).not.toHaveProperty('bold');
    await set('text', '');
    expect(object()).not.toHaveProperty('text');
    expect(object()).not.toHaveProperty('runs');
  });

  it('sets the room around the text, and whether its lines are wrapped', async () => {
    const { set, field, object } = open({ text: 'words' });
    expect(field<HTMLInputElement>('inset:left')!.value).toBe('9.6');
    await set('inset:left', '2');
    await set('wrap', false);
    expect(object()).toMatchObject({ textInsets: [2, 4.8, 9.6, 4.8], noWrap: true });
    await set('inset:left', '9.6');
    await set('wrap', true);
    expect(object()).not.toHaveProperty('textInsets');
    expect(object()).not.toHaveProperty('noWrap');
  });

  it('cannot be used while editing is locked', () => {
    const { field } = open({ shape: 'rightArrow', lockEdit: true });
    for (const key of ['shape', 'handle:0', 'flipH', 'dash', 'fontFamily', 'textDirection', 'underline']) {
      expect(field<HTMLInputElement>(key)!.disabled).toBe(true);
    }
  });
});

describe('the settings of a line', () => {
  it('makes a line an arrow by its heads, and back', async () => {
    const { set, field, object } = open({ kind: 'line' });
    expect([field('startHead')!.value, field('endHead')!.value]).toEqual(['none', 'none']);
    await set('endHead', 'triangle');
    expect(object().kind).toBe('arrow');
    expect(object()).not.toHaveProperty('endHead');
    await set('startHead', 'oval');
    await set('endHead', 'none');
    expect(object()).toMatchObject({ kind: 'arrow', startHead: 'oval', endHead: 'none' });
    await set('startHead', 'none');
    expect(object().kind).toBe('line');
    expect(object()).not.toHaveProperty('endHead');
  });

  it('takes another way, and has gaps', async () => {
    const { set, field, object } = open({ kind: 'arrow' });
    expect([...field('shape')!.options].map(({ value }) => value)).toEqual(['straight', ...LINE_FORMS]);
    await set('shape', 'bentConnector3');
    await set('handle:0', '25');
    await set('dash', 'dot');
    expect(object()).toMatchObject({ shape: 'bentConnector3', handles: [25_000], dash: 'dot' });
    await set('shape', 'straight');
    await set('dash', 'solid');
    for (const key of ['shape', 'handles', 'dash']) {
      expect(object()).not.toHaveProperty(key);
    }
  });

  it('has no text and no fill to set', () => {
    const { field } = open({ kind: 'line' });
    expect(['text', 'fill', 'textDirection'].map((key) => field(key))).toEqual([null, null, null]);
    expect(document.body.textContent).toContain(t('panel.objects.lineShape'));
  });
});

describe('the shadow of a shape', () => {
  const USUAL = { color: '#000000', clear: 60, blur: 6, distance: 4, angle: 45 };

  it('comes with its settings, falls where that is set, and goes', async () => {
    const { set, field, object, state, tab } = open({});
    expect(field('shadow')!.value).toBe('none');
    expect(field('shadow:blur')).toBeNull();
    await set('shadow', '45');
    expect(object().shadow).toEqual(USUAL);
    await set('shadow:distance', '10');
    await set('shadow', '180');
    expect(object().shadow).toEqual({ ...USUAL, distance: 10, angle: 180 });
    await set('shadow', 'none');
    expect(object()).not.toHaveProperty('shadow');
    state.undo(tab);
    expect(object().shadow).toMatchObject({ angle: 180 });
  });

  it('is around the shape, without a distance', async () => {
    const { set, field, object } = open({ shadow: { ...USUAL, turns: true } });
    await set('shadow', 'around');
    expect(object().shadow).toEqual({ ...USUAL, distance: 0, turns: true });
    expect(field('shadow')!.value).toBe('around');
    expect(field('shadow:distance')).toBeNull();
    await set('shadow', '90');
    expect(object().shadow).toEqual({ ...USUAL, angle: 90, turns: true });
  });

  it('stays within what it may be, and shows a direction without a name', async () => {
    const { set, field, object } = open({ shadow: { ...USUAL, angle: 30 } });
    expect(field('shadow')!.selectedOptions[0].textContent).toContain('30');
    await set('shadow:blur', '900');
    await set('shadow:clear', '-5');
    expect(object().shadow).toEqual({ ...USUAL, angle: 30, blur: 133, clear: 0 });
  });

  it('is there for a picture', async () => {
    const { set, object } = open({ kind: 'image', image: 'p1' });
    await set('shadow', '90');
    expect(object().shadow).toEqual({ ...USUAL, angle: 90 });
  });
});
