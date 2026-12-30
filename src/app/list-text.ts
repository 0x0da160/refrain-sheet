// SPDX-License-Identifier: MIT
/** Several names or places in one line, as the language sets them apart. */
import { t } from './i18n';

/** `items` in one line; when they are only the first of `total`, how many more there are follows. */
export function joinList(items: readonly string[], total = items.length): string {
  const list = items.join(t('list.separator'));
  const more = total - items.length;
  return more > 0 ? t('list.more', { list, n: more }) : list;
}

/** The names of files, sheets and the like as {@link joinList} has them, each in quotation marks. */
export function joinNames(names: readonly string[], total?: number): string {
  return joinList(
    names.map((name) => t('list.name', { name })),
    total,
  );
}
