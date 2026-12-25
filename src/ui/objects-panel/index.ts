// SPDX-License-Identifier: MIT
import { colorField } from '../color-picker';
import { ArrowDown, ArrowUp, Eye, EyeOff, List, Lock, Pin, Shapes, type IconNode } from 'lucide';
import type { Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { isWorkbook } from '../../core/editor-document';
import { chartOfRanges } from '../../core/workbook/chart/ranges';
import { chartData } from '../../core/workbook/chart/data';
import { showsDates } from '../../core/workbook/cell/number-format';
import {
  isLineKind,
  isPositionLocked,
  MAX_OBJECT_LINE_WIDTH,
  MAX_OBJECT_NAME_LENGTH,
  MAX_OBJECT_TEXT_LENGTH,
  OBJECT_TEXT_ALIGNS,
  OBJECT_TEXT_VALIGNS,
  objectDefaults,
  type ObjectCrop,
  type SheetObject,
} from '../../core/workbook/sheet/objects';
import {
  buildSidePanelChrome,
  type SidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
} from '../dialogs/side-panel';
import { formCheck, formField, formSection } from '../dialogs/form-layout';
import { clearChildren, el, focusOnOpen } from '../dom';
import { fontSizeSelect } from '../font-choices';
import type { Grid } from '../grid';
import { chartSections } from './chart';
import { isPhonePortrait } from '../../app/phone-layout';
import { isComposingKey } from '../ime';
import { iconButton, partButton, textButton } from '../components/button';
import { emptyState } from '../components/empty-state';

/** The optional flags an object carries as `true` or not at all. */
type Flag = 'hidden' | 'lockPosition' | 'lockEdit' | 'bold' | 'italic';

function withFlag(o: SheetObject, key: Flag, on: boolean): SheetObject {
  const next = { ...o };
  if (on) {
    next[key] = true;
  } else {
    delete next[key];
  }
  return next;
}

/** `o` with `key` set to `value`, or left out (the default) when `value` is undefined. */
function withValue<K extends keyof SheetObject>(
  o: SheetObject,
  key: K,
  value: SheetObject[K] | undefined,
): SheetObject {
  const next = { ...o };
  if (value === undefined) {
    delete next[key];
  } else {
    next[key] = value;
  }
  return next;
}

/**
 * The objects panel has two roles (design system D-53):
 *
 * - **Object List** (Insert > Object List…, a work panel): the shapes, pictures and charts on the active sheet, top first, each
 * with show/hide, the two locks (配置を固定 keeps it where it is; 編集をロック
 * also keeps its content and format as they are) and a step up or down the
 * stacking order; and, for the one selected object, its name, position,
 * size, rotation, fill, line and text (a picture: its crop, mirroring and
 * whether it keeps its shape; a chart: its settings, `chart/index.ts`). A dockable side panel like the
 * comments list, closed only by its ×. Every change is one undoable step
 * through `Commands.updateObjects`, which refuses what a lock forbids.
 * - **Settings** (a settings panel): selecting one object opens the panel by
 *   itself with that object's settings only, titled after its kind ("Chart
 *   Settings"); selecting another changes them, and selecting none closes it,
 *   so the panel under it comes back. Closed with ×, it stays closed for that
 *   object. Not on a phone held upright, where it would cover the sheet.
 */
export class ObjectsPanel {
  readonly element: HTMLElement;
  private readonly chrome: SidePanelChrome;
  private readonly body: HTMLElement;
  /** Set while a field's change is applied: the redraw waits (see {@link update}). */
  private deferRender = false;
  /** Whether the panel is the Object List or the selected object's settings. */
  private mode: 'list' | 'settings' = 'list';
  /** The object whose settings were closed with ×: they open by themselves again only for another. */
  private dismissed: string | null = null;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
    private readonly grid: Grid,
  ) {
    this.element = el('div', {
      className: 'side-panel objects-panel',
      attrs: { role: 'complementary', 'aria-label': t('panel.objects.title') },
    });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: Shapes,
      title: t('panel.objects.title'),
      closeLabel: t('panel.objects.close'),
      onClose: () => this.closeFromKeyboard(),
    });
    this.body = el('div', { className: 'dialog-body form-layout' });
    this.element.append(this.chrome.heading, this.body, this.chrome.resizeHandle);
    this.element.hidden = true;
    this.element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !isComposingKey(event)) {
        event.preventDefault();
        this.closeFromKeyboard();
      }
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Insert > Object List…: the list of every object, which stays open. */
  open(): void {
    this.mode = 'list';
    this.show();
    this.render();
  }

  /**
   * The selected object's settings (a double press or Enter on it), even
   * after × closed them. With `takeFocus` (Enter, the object bar's Settings,
   * the object's menu) the keyboard moves to the first field, so the
   * settings can be changed without a pointer; a double press leaves it on
   * the object's text.
   */
  openSettings(takeFocus = false): void {
    this.dismissed = null;
    this.mode = 'settings';
    this.show();
    this.render();
    const first = takeFocus
      ? this.body.querySelector<HTMLElement>(':is(input, select, textarea, button):not(:disabled)')
      : null;
    if (first) {
      focusOnOpen(this.element, first);
    }
  }

  close(): void {
    if (this.mode === 'settings') {
      const tab = this.state.activeTab;
      this.dismissed = tab ? (this.state.objectSelection.selected(tab)[0] ?? null) : null;
    }
    this.hide();
  }

  /**
   * × or Escape: close, and when the keyboard was in the panel hand it back
   * to the selected object (or the grid), so it is not left on the page.
   */
  private closeFromKeyboard(): void {
    const hadFocus = this.element.contains(document.activeElement);
    const tab = this.state.activeTab;
    const id = tab ? this.state.objectSelection.selected(tab)[0] : undefined;
    this.close();
    if (hadFocus) {
      if (id) {
        this.grid.focusObject(id);
      } else {
        this.grid.focusGrid();
      }
    }
  }

  private show(): void {
    if (!this.isOpen) {
      showDockedPanel(this.element);
    }
  }

  private hide(): void {
    hideDockedPanel(this.element);
  }

  /** Re-translate the title (locale change) and redraw. */
  refresh(): void {
    this.render();
  }

  /** Open, change or close the settings with the object selection; then redraw. */
  private followSelection(): void {
    const tab = this.state.activeTab;
    const selected = tab ? this.state.objectSelection.selected(tab) : [];
    if (selected.length === 0) {
      this.dismissed = null;
      if (this.isOpen && this.mode === 'settings') {
        this.hide();
      }
    } else if (
      !this.isOpen &&
      selected.length === 1 &&
      selected[0] !== this.dismissed &&
      !isPhonePortrait()
    ) {
      this.dismissed = null;
      this.mode = 'settings';
      this.show();
    }
  }

  private relabel(tab: Tab | null): void {
    const doc = tab?.doc;
    const id = tab ? this.state.objectSelection.selected(tab)[0] : undefined;
    const kind = isWorkbook(doc) ? doc.objects.find((o) => o.id === id)?.kind : undefined;
    const settings = this.mode === 'settings';
    const title =
      settings && kind
        ? t('panel.objects.settings', { kind: t(`object.kind.${kind}`) })
        : t('panel.objects.title');
    this.chrome.relabel(title, t(settings ? 'panel.objects.closeSettings' : 'panel.objects.close'));
    this.element.setAttribute('aria-label', title);
  }

  render(): void {
    this.followSelection();
    if (!this.isOpen) {
      return;
    }
    if (this.deferRender) {
      setTimeout(() => this.render(), 0);
      return;
    }
    // Redrawing replaces every control: keep the keyboard where it was.
    const focused = document.activeElement;
    const focusKey =
      focused instanceof HTMLElement && this.body.contains(focused) ? focused.dataset.focusKey : undefined;
    clearChildren(this.body);
    const tab = this.state.activeTab;
    this.relabel(tab);
    if (!tab || !isWorkbook(tab.doc) || tab.doc.activeSheet.kind !== 'grid') {
      this.body.append(emptyState(t('panel.objects.unavailable')));
      return;
    }
    const objects = tab.doc.objects;
    if (objects.length === 0) {
      this.body.append(emptyState(t('panel.objects.empty')));
      return;
    }
    const selected = this.state.objectSelection.selected(tab);
    if (this.mode === 'list') {
      this.body.append(formSection(null, [this.list(tab, objects, selected)]));
    }
    if (selected.length === 1) {
      const object = objects.find((o) => o.id === selected[0]);
      if (object) {
        this.body.append(...this.properties(tab, object));
      }
    } else if (selected.length > 1) {
      this.body.append(
        el('p', { className: 'dialog-note', text: t('panel.objects.many', { n: selected.length }) }),
      );
    }
    this.body.append(el('p', { className: 'dialog-note', text: t('panel.objects.hint') }));
    if (this.mode === 'settings') {
      const list = textButton({ label: t('panel.objects.showList'), icon: List });
      list.addEventListener('click', () => this.open());
      this.body.append(list);
    }
    if (focusKey) {
      this.body.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus();
    }
  }

  /**
   * Apply the fields `next` changes from `before` (the object as this panel
   * drew it) to the object as it is now, so a change made from a control
   * drawn before an earlier change still keeps that earlier one. After a
   * field's change the redraw waits for the keyboard to reach the next field
   * (`defer`), so Tab still moves on.
   */
  private update(tab: Tab, before: SheetObject, next: SheetObject, label: string, defer = true): void {
    const current = this.commands.objectsOf(tab).find((x) => x.id === before.id) ?? before;
    const merged: Record<string, unknown> = { ...current };
    const was = before as unknown as Record<string, unknown>;
    const now = next as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (was[key] !== now[key]) {
        if (now[key] === undefined) {
          delete merged[key];
        } else {
          merged[key] = now[key];
        }
      }
    }
    this.deferRender = defer;
    try {
      this.commands.updateObjects(tab, [merged as unknown as SheetObject], label);
    } finally {
      this.deferRender = false;
    }
  }

  // ----- The list -----

  private list(tab: Tab, objects: readonly SheetObject[], selected: readonly string[]): HTMLElement {
    const list = el('ol', {
      className: 'tool-list objects-list',
      attrs: { 'aria-label': t('panel.objects.list') },
    });
    // Top of the stack first, like the drawing order seen from above.
    const topFirst = [...objects].reverse();
    for (const [i, o] of topFirst.entries()) {
      const isSelected = selected.includes(o.id);
      const toggle = (
        icon: IconNode,
        labelKey: string,
        key: Flag,
        pressed: boolean,
        on: boolean,
      ): HTMLElement => {
        const button = this.tool(icon, t(labelKey, { name: o.name }), `${o.id}:${key}`, () =>
          this.update(tab, o, withFlag(o, key, on), 'history.objectState', false),
        );
        button.setAttribute('aria-pressed', String(pressed));
        return button;
      };
      const name = partButton('tool-row-name', {
        className: 'objects-name',
        text: o.name,
        attrs: { 'aria-pressed': String(isSelected), 'data-focus-key': `${o.id}:name` },
      });
      name.addEventListener('click', (event) => {
        const ids =
          event.ctrlKey || event.metaKey || event.shiftKey
            ? isSelected
              ? selected.filter((id) => id !== o.id)
              : [...selected, o.id]
            : [o.id];
        this.state.objectSelection.select(tab, ids);
      });
      const move = (offset: number): void => {
        const order = topFirst.slice();
        const [item] = order.splice(i, 1);
        order.splice(i + offset, 0, item);
        this.commands.replaceObjects(tab, order.reverse(), 'history.objectOrder');
      };
      const up = this.tool(ArrowUp, t('panel.objects.forward', { name: o.name }), `${o.id}:up`, () =>
        move(-1),
      );
      const down = this.tool(ArrowDown, t('panel.objects.backward', { name: o.name }), `${o.id}:down`, () =>
        move(1),
      );
      (up as HTMLButtonElement).disabled = i === 0;
      (down as HTMLButtonElement).disabled = i === topFirst.length - 1;
      list.append(
        el(
          'li',
          { className: `tool-row${isSelected ? ' selected' : ''}`, attrs: { 'data-object-id': o.id } },
          [
            toggle(o.hidden ? EyeOff : Eye, 'panel.objects.shown', 'hidden', !o.hidden, !o.hidden),
            name,
            toggle(
              Pin,
              'panel.objects.lockPosition',
              'lockPosition',
              o.lockPosition === true,
              !o.lockPosition,
            ),
            toggle(Lock, 'panel.objects.lockEdit', 'lockEdit', o.lockEdit === true, !o.lockEdit),
            up,
            down,
          ],
        ),
      );
    }
    return list;
  }

  private tool(icon: IconNode, label: string, focusKey: string, onClick: () => void): HTMLElement {
    const button = iconButton({
      label: label,
      icon: icon,
      small: true,
      attrs: { 'data-focus-key': focusKey },
    });
    button.addEventListener('click', onClick);
    return button;
  }

  // ----- The selected object's properties -----

  private properties(tab: Tab, o: SheetObject): HTMLElement[] {
    const positionLocked = isPositionLocked(o);
    const editLocked = o.lockEdit === true;
    const name = this.input('text', 'name', o.name, editLocked, (value) => {
      const text = value.trim().slice(0, MAX_OBJECT_NAME_LENGTH);
      if (text !== '') {
        this.update(tab, o, { ...o, name: text }, 'history.editObject');
      }
    });
    name.maxLength = MAX_OBJECT_NAME_LENGTH;
    const sections = [
      formSection(null, [formField(t('panel.objects.name'), name)]),
      this.placement(tab, o, positionLocked),
    ];
    const doc = tab.doc;
    if (o.chart && isWorkbook(doc)) {
      sections.push(
        ...chartSections({
          spec: o.chart,
          data: chartData(doc, o.chart),
          hasDays: showsDates(chartData(doc, { ...o.chart, xAxis: { dates: true } })?.dateFormat),
          sheets: doc.sheets,
          language: doc.displayLanguage,
          ofRanges: (ranges, type) => chartOfRanges(doc, ranges, type),
          disabled: editLocked,
          apply: (chart) => this.update(tab, o, { ...o, chart }, 'history.editObject'),
          editData: (rows) => this.commands.objectActions.setChartData(tab, o.id, rows),
          dataToSheet: () => {
            const name = this.commands.objectActions.chartDataToSheet(tab, o.id);
            if (name) this.commands.notify(t('notify.chartDataToSheet', { name }), 'info');
          },
        }),
      );
    } else if (o.kind === 'image') {
      sections.push(this.picture(tab, o, editLocked, positionLocked));
    } else {
      sections.push(this.style(tab, o, editLocked));
    }
    if (!isLineKind(o.kind) && o.kind !== 'image' && o.kind !== 'chart') {
      sections.push(this.textSection(tab, o, editLocked));
    }
    return sections;
  }

  /** Position and size, in pixels at 100% zoom, and rotation. */
  private placement(tab: Tab, o: SheetObject, positionLocked: boolean): HTMLElement {
    const fromText = (text: string): number | null => {
      const value = Number(text);
      return text.trim() === '' || !Number.isFinite(value) || value < 0 ? null : Math.round(value);
    };
    const at = this.grid.objectPosition(tab, o);
    const keepsRatio = o.kind === 'image' && o.aspectFree !== true;
    const number = (key: string, px: number, apply: (px: number) => SheetObject): HTMLElement => {
      const input = this.input('number', key, String(Math.round(px)), positionLocked, (value) => {
        const next = fromText(value);
        if (next !== null) {
          this.update(tab, o, apply(next), 'history.moveObject');
        }
      });
      input.min = '0';
      input.step = '1';
      return formField(t(`panel.objects.${key}`), input);
    };
    const rotation = this.input('number', 'rotation', String(o.rotation ?? 0), positionLocked, (value) => {
      const degrees = Number(value);
      if (value.trim() !== '' && Number.isFinite(degrees)) {
        const r = Math.round((((degrees % 360) + 360) % 360) * 10) / 10;
        this.update(
          tab,
          o,
          withValue(o, 'rotation', r === 0 || r === 360 ? undefined : r),
          'history.moveObject',
        );
      }
    });
    rotation.step = '1';
    return formSection(t('panel.objects.placement'), [
      el('div', { className: 'form-grid form-grid-pair' }, [
        number('x', at.x, (x) => this.grid.objectMovedTo(tab, o, x, at.y)),
        number('y', at.y, (y) => this.grid.objectMovedTo(tab, o, at.x, y)),
        // A picture that keeps its shape follows one side with the other.
        number('width', o.width, (width) =>
          keepsRatio && o.width > 0
            ? { ...o, width, height: Math.round((width * o.height) / o.width) }
            : { ...o, width },
        ),
        number('height', o.height, (height) =>
          keepsRatio && o.height > 0
            ? { ...o, height, width: Math.round((height * o.width) / o.height) }
            : { ...o, height },
        ),
        formField(t('panel.objects.rotation'), rotation),
      ]),
    ]);
  }

  /**
   * A picture's shape and crop: whether resizing keeps its width-to-height
   * ratio, mirroring, and how much is cut off each side (percent).
   */
  private picture(tab: Tab, o: SheetObject, editLocked: boolean, positionLocked: boolean): HTMLElement {
    const check = (
      key: 'aspectFree' | 'flipH' | 'flipV',
      checked: boolean,
      disabled: boolean,
    ): HTMLElement => {
      const box = el('input', { attrs: { type: 'checkbox', 'data-focus-key': key } }) as HTMLInputElement;
      box.checked = checked;
      box.disabled = disabled;
      box.addEventListener('change', () => {
        const on = key === 'aspectFree' ? !box.checked : box.checked;
        const label = key === 'aspectFree' ? 'history.editObject' : 'history.moveObject';
        this.update(tab, o, withValue(o, key, on ? true : undefined), label);
      });
      return formCheck(box, t(`panel.objects.${key === 'aspectFree' ? 'keepAspect' : key}`));
    };
    const crop = o.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const side = (key: keyof ObjectCrop): HTMLElement => {
      // Cropping cuts the picture down rather than stretching what is left, so it resizes the box.
      const locked = editLocked || positionLocked;
      const input = this.input('number', `crop:${key}`, String(crop[key]), locked, (value) => {
        const percent = Math.round(Number(value) * 10) / 10;
        const next = { ...crop, [key]: percent };
        if (
          value.trim() === '' ||
          !Number.isFinite(percent) ||
          percent < 0 ||
          next.top + next.bottom >= 100 ||
          next.left + next.right >= 100
        ) {
          return;
        }
        const none = Object.values(next).every((v) => v === 0);
        const across = (100 - next.left - next.right) / (100 - crop.left - crop.right);
        const down = (100 - next.top - next.bottom) / (100 - crop.top - crop.bottom);
        const cropped = {
          ...withValue(o, 'crop', none ? undefined : next),
          width: Math.max(1, Math.round(o.width * across)),
          height: Math.max(1, Math.round(o.height * down)),
        };
        this.update(tab, o, cropped, 'history.editObject');
      });
      input.min = '0';
      input.max = '99';
      input.step = '1';
      return formField(t(`panel.objects.crop.${key}`), input);
    };
    return formSection(t('panel.objects.picture'), [
      check('aspectFree', o.aspectFree !== true, editLocked),
      check('flipH', o.flipH === true, positionLocked),
      check('flipV', o.flipV === true, positionLocked),
      el('p', { className: 'dialog-note', text: t('panel.objects.crop') }),
      el('div', { className: 'form-grid form-grid-pair' }, [
        side('top'),
        side('bottom'),
        side('left'),
        side('right'),
      ]),
    ]);
  }

  /** Fill and line. */
  private style(tab: Tab, o: SheetObject, editLocked: boolean): HTMLElement {
    const d = objectDefaults(o.kind);
    const style: HTMLElement[] = [];
    if (!isLineKind(o.kind)) {
      style.push(...this.paint(tab, o, 'fill', o.fill ?? d.fill, editLocked));
    }
    style.push(...this.paint(tab, o, 'stroke', o.stroke ?? d.stroke, editLocked));
    const lineWidth = this.input(
      'number',
      'strokeWidth',
      String(o.strokeWidth ?? d.strokeWidth),
      editLocked,
      (value) => {
        const width = Math.round(Number(value));
        if (value.trim() !== '' && width >= 1 && width <= MAX_OBJECT_LINE_WIDTH) {
          this.update(tab, o, { ...o, strokeWidth: width }, 'history.editObject');
        }
      },
    );
    // Whole pixels only (see `wholePixels`).
    lineWidth.min = '1';
    lineWidth.max = String(MAX_OBJECT_LINE_WIDTH);
    lineWidth.step = '1';
    style.push(formField(t('panel.objects.strokeWidth'), lineWidth));
    return formSection(t('panel.objects.style'), style);
  }

  /** The text on a shape or text box. */
  private textSection(tab: Tab, o: SheetObject, editLocked: boolean): HTMLElement {
    const d = objectDefaults(o.kind);
    const text = el('textarea', {
      attrs: { rows: '3', 'data-focus-key': 'text', maxlength: String(MAX_OBJECT_TEXT_LENGTH) },
    }) as HTMLTextAreaElement;
    text.value = o.text ?? '';
    text.disabled = editLocked;
    text.addEventListener('change', () =>
      this.update(
        tab,
        o,
        withValue(o, 'text', text.value === '' ? undefined : text.value),
        'history.editObject',
      ),
    );
    const color = this.color(
      'textColor',
      o.textColor ?? '#000000',
      editLocked,
      t('panel.objects.textColor'),
      (value) => this.update(tab, o, { ...o, textColor: value }, 'history.editObject'),
    );
    const size = fontSizeSelect(
      o.fontSize ?? null,
      (points) => this.update(tab, o, withValue(o, 'fontSize', points ?? undefined), 'history.editObject'),
      { 'data-focus-key': 'fontSize' },
      undefined,
      true,
    );
    size.disabled = editLocked;
    const check = (key: 'bold' | 'italic'): HTMLElement => {
      const box = el('input', { attrs: { type: 'checkbox', 'data-focus-key': key } }) as HTMLInputElement;
      box.checked = o[key] === true;
      box.disabled = editLocked;
      box.addEventListener('change', () =>
        this.update(tab, o, withFlag(o, key, box.checked), 'history.editObject'),
      );
      return formCheck(box, t(`panel.objects.${key}`));
    };
    const choice = <T extends string>(
      key: 'align' | 'valign',
      values: readonly T[],
      current: T,
    ): HTMLElement => {
      const select = el('select', { attrs: { 'data-focus-key': key } }) as HTMLSelectElement;
      for (const value of values) {
        select.append(el('option', { text: t(`panel.objects.${key}.${value}`), attrs: { value } }));
      }
      select.value = current;
      select.disabled = editLocked;
      select.addEventListener('change', () =>
        this.update(tab, o, { ...o, [key]: select.value } as SheetObject, 'history.editObject'),
      );
      return formField(t(`panel.objects.${key}`), select);
    };
    return formSection(t('panel.objects.text'), [
      formField(t('panel.objects.textContent'), text),
      el('div', { className: 'form-grid form-grid-pair' }, [
        formField(t('panel.objects.textColor'), color),
        formField(t('panel.objects.fontSize'), size),
        choice('align', OBJECT_TEXT_ALIGNS, o.align ?? d.align),
        choice('valign', OBJECT_TEXT_VALIGNS, o.valign ?? d.valign),
      ]),
      check('bold'),
      check('italic'),
    ]);
  }

  /** A colour picker with a "none" box, for the fill or the line. */
  private paint(
    tab: Tab,
    o: SheetObject,
    key: 'fill' | 'stroke',
    value: string,
    disabled: boolean,
  ): HTMLElement[] {
    const none = el('input', {
      attrs: { type: 'checkbox', 'data-focus-key': `${key}:none` },
    }) as HTMLInputElement;
    none.checked = value === 'none';
    none.disabled = disabled;
    const color = this.color(
      key,
      value === 'none' ? '#ffffff' : value,
      disabled || value === 'none',
      t(`panel.objects.${key}`),
      (next) => this.update(tab, o, { ...o, [key]: next }, 'history.editObject'),
    );
    none.addEventListener('change', () =>
      this.update(
        tab,
        o,
        { ...o, [key]: none.checked ? 'none' : color.value.toLowerCase() },
        'history.editObject',
      ),
    );
    return [formField(t(`panel.objects.${key}`), color), formCheck(none, t(`panel.objects.${key}.none`))];
  }

  /** A color field (the shared picker) that reports each pick. */
  private color(
    key: string,
    value: string,
    disabled: boolean,
    label: string,
    onChange: (value: string) => void,
  ): HTMLButtonElement {
    const field = colorField(null, value, label);
    field.dataset.focusKey = key;
    field.disabled = disabled;
    field.addEventListener('change', () => onChange(field.value.toLowerCase()));
    return field;
  }

  private input(
    type: string,
    key: string,
    value: string,
    disabled: boolean,
    onChange: (value: string) => void,
  ): HTMLInputElement {
    const input = el('input', { attrs: { type, 'data-focus-key': key } }) as HTMLInputElement;
    input.value = value;
    input.disabled = disabled;
    input.addEventListener('change', () => onChange(input.value));
    return input;
  }
}
