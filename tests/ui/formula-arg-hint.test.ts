// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * While the caret is in a function's arguments, the formula field shows the
 * call's signature with the argument being typed in bold, and its
 * description. Completing a name hides it; accepting a name shows the first
 * argument.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale, t } from '../../src/app/i18n';
import { FormulaAutocomplete } from '../../src/ui/formula-autocomplete';

let field: HTMLInputElement;
let autocomplete: FormulaAutocomplete;

beforeEach(() => {
  setLocale('en');
  document.body.textContent = '';
  field = document.createElement('input');
  document.body.append(field);
  autocomplete = new FormulaAutocomplete(field, document.body, false);
});

function type(value: string, caret = value.length): void {
  field.value = value;
  field.setSelectionRange(caret, caret);
  autocomplete.update();
}

const current = (): string | null =>
  autocomplete.hint.hidden ? null : (autocomplete.hint.querySelector('.ac-arg')?.textContent ?? '');

describe('the argument hint', () => {
  it('shows the signature with the argument being typed, and the description', () => {
    type('=VLOOKUP(A1, ');
    expect(current()).toBe('table');
    expect(autocomplete.hint.querySelector('.ac-sig')!.textContent).toBe(
      'VLOOKUP(lookup, table, col_index, [range_lookup])',
    );
    expect(autocomplete.hint.querySelector('.ac-desc')!.textContent).toBe(t('formula.fn.VLOOKUP'));
    expect(autocomplete.hint.getAttribute('role')).toBe('status');
    type('=VLOOKUP(A1, B:C, ');
    expect(current()).toBe('col_index');
  });

  it('keeps the same content while typing within one argument', () => {
    type('=IF(A1');
    const sig = autocomplete.hint.querySelector('.ac-sig');
    type('=IF(A1>');
    expect(autocomplete.hint.querySelector('.ac-sig')).toBe(sig);
  });

  it('gives way to the list while a name is completed, and shows the first argument once it is accepted', () => {
    type('=ROUND(SU');
    expect(autocomplete.isOpen).toBe(true);
    expect(current()).toBeNull();
    expect(autocomplete.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))).toBe(
      true,
    );
    expect(field.value).toBe('=ROUND(SUM(');
    expect(current()).toBe('value');
  });

  it('follows the caret moved with the arrow keys', () => {
    type('=IF(A1, B1, C1)', 13);
    expect(current()).toBe('else');
    field.setSelectionRange(5, 5);
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));
    expect(current()).toBe('condition');
  });

  it('is hidden outside a call, and by hide()', () => {
    type('=SUM(A1)+');
    expect(current()).toBeNull();
    type('=SUM(');
    expect(current()).toBe('value');
    autocomplete.hide();
    expect(current()).toBeNull();
    autocomplete.dispose();
    expect(autocomplete.hint.isConnected).toBe(false);
  });
});
