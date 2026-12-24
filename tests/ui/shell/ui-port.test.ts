// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The app's UI port hands every argument through to the dialogs: an optional
 * argument a forwarding arrow leaves out would still compile, so the ones
 * that matter are checked here.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Dialogs } from '../../../src/ui/dialogs';
import { createUiPort, type UiPortParts } from '../../../src/ui/shell/ui-port';

describe('createUiPort', () => {
  it('passes the Number Format preview number and date preview to the dialog', async () => {
    const chooseNumberFormat = vi.fn(async () => null);
    const port = createUiPort({ dialogs: { chooseNumberFormat } as unknown as Dialogs } as UiPortParts);
    const dates = { sample: 46372, language: 'ja' as const };
    await port.chooseNumberFormat(null, 42, dates);
    expect(chooseNumberFormat).toHaveBeenCalledWith(null, 42, dates);
  });
});
