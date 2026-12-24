// SPDX-License-Identifier: MIT
import { t } from '../app/i18n';
import type { FunctionInfo } from '../core/formula';

/** What a function does, in a sentence; an older name says which function it is the older name of. */
export function functionDescription({
  name,
  olderNameOf,
}: Pick<FunctionInfo, 'name' | 'olderNameOf'>): string {
  return olderNameOf ? t('formula.fn.older', { name: olderNameOf }) : t(`formula.fn.${name}`);
}
