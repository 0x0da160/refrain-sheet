// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Selected objects saved as one picture (the SVG, the file name, the
 * command and what it leaves out), and objects in File > Print….
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { objectImageName } from '../../src/app/commands/object-export';
import { DEFAULT_PRINT_SETTINGS } from '../../src/core/print-layout';
import { RsfDocument } from '../../src/core/rsf/document';
import type { SheetObject } from '../../src/core/workbook/sheet/objects';
import { objectsSvg, svgFileText, type TextSetting } from '../../src/ui/object-export';
import { printTab } from '../../src/ui/print/view';

const text: TextSetting = { family: 'sans-serif', measure: (s) => s.length * 7 };

const shape = (id: string, extra: Partial<SheetObject> = {}) =>
  ({
    id,
    name: id,
    kind: 'rect',
    row: 0,
    col: 0,
    dx: 0,
    dy: 0,
    width: 40,
    height: 20,
    ...extra,
  }) as SheetObject;

function book(objects: SheetObject[] = []) {
  const state = new AppState();
  const doc = RsfDocument.empty('b.rsf', 10, 5, 'Sheet1');
  doc.setObjectsOn(undefined, objects);
  doc.markSaved();
  const tab = state.addTab('b.rsf', doc, null);
  return { state, doc, tab };
}

afterEach(() => {
  document.body.textContent = '';
  vi.restoreAllMocks();
});

describe('objects as a picture', () => {
  it('draws the objects in one SVG just big enough, keeping their places and order', () => {
    const { doc } = book();
    const drawn = objectsSvg(
      doc,
      [
        { o: shape('a', { fill: '#ff0000' }), x: 100, y: 50 },
        { o: shape('b', { kind: 'ellipse' }), x: 130, y: 60 },
      ],
      text,
    )!;
    expect([drawn.width, drawn.height]).toEqual([70, 30]);
    const groups = Array.from(drawn.svg.children);
    expect(groups.map((g) => g.getAttribute('transform'))).toEqual(['translate(0 0)', 'translate(30 10)']);
    expect(groups[0].querySelector('rect')?.getAttribute('fill')).toBe('#ff0000');
    expect(groups[1].querySelector('ellipse')).not.toBeNull();
    // No background: nothing is drawn behind the objects.
    expect(drawn.svg.firstElementChild?.tagName).toBe('g');
    expect(svgFileText(drawn.svg)).toMatch(/^<\?xml[^>]*>\n<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  });

  it('has room for a shadow, which falls the same way when the object is turned', () => {
    const { doc } = book();
    const shadow = { color: '#112233', clear: 60, blur: 5, distance: 10, angle: 0 };
    const sizeOf = (extra: Partial<SheetObject>): number[] => {
      const { width, height } = objectsSvg(doc, [{ o: shape('a', extra), x: 0, y: 0 }], text)!;
      return [width, height].map(Math.round);
    };
    const [width, height] = sizeOf({});
    expect(sizeOf({ shadow })).toEqual([width + 15, height + 10]);
    const { svg } = objectsSvg(doc, [{ o: shape('a', { shadow, rotation: 90 }), x: 0, y: 0 }], text)!;
    const [filter, drop] = [svg.querySelector('filter')!, svg.querySelector('feDropShadow')!];
    expect(svg.querySelector(`[filter="url(#${filter.id})"]`)).not.toBeNull();
    // Turned with the object by a quarter, it goes to the right again.
    expect(Math.round(Number(drop.getAttribute('dx')))).toBe(0);
    expect(Math.round(Number(drop.getAttribute('dy')))).toBe(-10);
    expect(drop.getAttribute('flood-color')).toBe('#112233');
    expect(drop.getAttribute('flood-opacity')).toBe('0.4');
  });

  it('wraps shape text to the shape and keeps its colour, black when none is set', () => {
    const { doc } = book();
    const o = shape('t', {
      kind: 'text',
      width: 60,
      height: 60,
      text: 'one two three',
      textColor: '#336699',
    });
    const drawn = objectsSvg(doc, [{ o, x: 0, y: 0 }], text)!;
    const node = drawn.svg.querySelector('text')!;
    expect(Array.from(node.querySelectorAll('tspan')).map((s) => s.textContent)).toEqual([
      'one',
      'two',
      'three',
    ]);
    expect(node.getAttribute('fill')).toBe('#336699');
    const plain = objectsSvg(doc, [{ o: { ...o, textColor: undefined }, x: 0, y: 0 }], text)!;
    expect(plain.svg.querySelector('text')?.getAttribute('fill')).toBe('#000000');
  });

  it('sets each part of the text in its own look, wrapped as wide as its letters are', () => {
    const { doc } = book();
    const o = shape('t', {
      ...{ kind: 'text', width: 100, height: 60, text: 'one two three', textInsets: [0, 0, 0, 0] },
      runs: [{ text: 'one ' }, { text: 'two', fontSize: 30, underline: true }, { text: ' three' }],
    });
    const wide: TextSetting = {
      family: 'sans-serif',
      measure: (s, font) => (s.length * Number(/([\d.]+)px/.exec(font)![1])) / 2,
    };
    const { svg } = objectsSvg(doc, [{ o, x: 0, y: 0 }], wide)!;
    const spans = [...svg.querySelectorAll('tspan')];
    // 'one ' is 24 px wide and 'two' 60.
    expect(spans.map((span) => [span.textContent, span.hasAttribute('x')])).toEqual([
      ['one ', true],
      ['two', false],
      ['three', true],
    ]);
    expect(spans.map((span) => span.getAttribute('font-size'))).toEqual(['12', '40', '12']);
    expect(spans.map((span) => span.getAttribute('text-decoration'))).toEqual([null, 'underline', null]);
    const { svg: long } = objectsSvg(doc, [{ o: { ...o, noWrap: true }, x: 0, y: 0 }], wide)!;
    expect([...long.querySelectorAll('tspan')].filter((span) => span.hasAttribute('x'))).toHaveLength(1);
  });

  it('draws the border of a picture over it, and none where it has none', () => {
    const { doc } = book();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const image = doc.images.add({ type: 'image/png', bytes });
    const own = shape('a', { kind: 'image', image });
    const lined = { ...own, id: 'b', stroke: '#ff0000', strokeWidth: 2 };
    const { svg } = objectsSvg(
      doc,
      [own, lined].map((o) => ({ o, x: 0, y: 0 })),
      text,
    )!;
    const [plain, border] = [...svg.children].map((node) => node.querySelector('[stroke="#ff0000"]'));
    expect(plain).toBeNull();
    expect(border!.getAttribute('fill')).toBe('none');
    expect(border!.getAttribute('stroke-width')).toBe('2');
  });

  it('grows the picture to hold what is drawn outside of the box', () => {
    const { doc } = book();
    const balloon = shape('b', { shape: 'wedgeRectCallout', handles: [0, 150_000], width: 100, height: 40 });
    expect(objectsSvg(doc, [{ o: balloon, x: 0, y: 0 }], text)).toMatchObject({ width: 100, height: 80 });
    const above = { ...balloon, flipV: true as const };
    const drawn = objectsSvg(doc, [{ o: above, x: 0, y: 100 }], text)!;
    expect(drawn.height).toBe(80);
    expect(drawn.svg.querySelector('g')!.getAttribute('transform')).toBe('translate(0 40)');
  });

  it('grows the picture to hold a rotated object', () => {
    const { doc } = book();
    const drawn = objectsSvg(
      doc,
      [{ o: shape('r', { width: 40, height: 40, rotation: 45 }), x: 0, y: 0 }],
      text,
    )!;
    expect(drawn.width).toBe(58);
    expect(drawn.svg.querySelector('g')?.getAttribute('transform')).toContain('rotate(45 20 20)');
  });

  it('names the file after the one object, or in general for several', () => {
    expect(objectImageName([shape('a', { name: 'Plan: A/B' })], 'png')).toBe('Plan_ A_B.png');
    expect(objectImageName([shape('a'), shape('b')], 'svg')).toBe('objects.svg');
  });
});

describe('Save Objects as SVG Image…', () => {
  function setup(objects: SheetObject[]) {
    const { state, doc, tab } = book(objects);
    const notify = vi.fn();
    const ui = new Proxy({ notify } as unknown as UiPort, {
      get: (_target, key) => (key === 'notify' ? notify : vi.fn(async () => null)),
    });
    const commands = new Commands(state, ui, document);
    const render = vi.fn(async () => new Uint8Array([1, 2, 3]));
    commands.objectImages = { render, toPng: vi.fn(async () => null) };
    return { state, doc, tab, commands, render, notify };
  }

  it('saves the shown selected objects and leaves hidden ones out', async () => {
    const { state, tab, commands, render, notify } = setup([
      shape('a'),
      shape('b', { hidden: true }),
      shape('c'),
    ]);
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    state.objectSelection.select(tab, ['a', 'b', 'c']);
    await commands.run('object.saveAsSvg');
    expect(render).toHaveBeenCalledTimes(1);
    const [, objects, format] = render.mock.calls[0] as unknown as [unknown, SheetObject[], string];
    expect(objects.map((o) => o.id)).toEqual(['a', 'c']);
    expect(format).toBe('svg');
    expect(click).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('objects.svg'), 'info');
  });

  it('is off when nothing shown is selected', () => {
    const { state, tab, commands } = setup([shape('a', { hidden: true }), shape('b')]);
    expect(commands.isEnabled('object.saveAsPng')).toBe(false);
    state.objectSelection.select(tab, ['a']);
    expect(commands.isEnabled('object.saveAsPng')).toBe(false);
    state.objectSelection.select(tab, ['b']);
    expect(commands.isEnabled('object.saveAsPng')).toBe(true);
  });
});

describe('objects in print', () => {
  /** Print and keep a copy of the layer as the browser would print it. */
  function printed(state: AppState, tab: ReturnType<AppState['addTab']>): HTMLElement {
    let copy: HTMLElement | null = null;
    const win = {
      document,
      onafterprint: null,
      addEventListener: (type: string, fn: () => void) => window.addEventListener(type, fn),
      removeEventListener: (type: string, fn: () => void) => window.removeEventListener(type, fn),
      print: () => {
        copy = document.querySelector<HTMLElement>('.print-root')!.cloneNode(true) as HTMLElement;
        window.dispatchEvent(new Event('afterprint'));
      },
    } as unknown as Window;
    printTab(state, tab, DEFAULT_PRINT_SETTINGS, win);
    return copy!;
  }

  it('draws shown objects at their place, in stacking order, and leaves hidden ones out', () => {
    const { state, doc, tab } = book([
      shape('a', { row: 1, col: 1, dx: 5, dy: 7, text: 'Hi' }),
      shape('h', { row: 1, col: 1, hidden: true }),
      shape('b', { row: 3, col: 2 }),
    ]);
    doc.setCell(0, 0, 'x');
    const root = printed(state, tab);
    const drawn = [...root.querySelectorAll<HTMLElement>('.print-objects > .sheet-object')];
    // The later one is drawn over the one before it.
    expect(drawn.map(({ dataset }) => dataset.objectId)).toEqual(['a', 'b']);
    // One column of 104 px is before it; the rows have no height in jsdom.
    expect([drawn[0].style.left, drawn[0].style.top]).toEqual(['109px', '7px']);
    // The rows reach the last one an object covers even though only A1 holds a value.
    const { row, dy, height } = doc.objects[2];
    expect(root.querySelectorAll('tbody tr')).toHaveLength(row + Math.ceil((dy + height) / 24));
  });

  it('prints a sheet that holds only objects', () => {
    const { state, tab } = book([shape('a', { row: 2, col: 0 })]);
    const root = printed(state, tab);
    expect(root.querySelectorAll('[data-object-id="a"]')).toHaveLength(1);
  });
});
