// SPDX-License-Identifier: MIT
/**
 * What the Time Zone dialog's list says beside each zone, and the words it is
 * found by: its offset from UTC now, its name in the reader's language
 * ("Japan Standard Time"), and other names of the big cities
 * (`timezone.alias.<zone>`), since the zones themselves are only named in
 * English ("Asia/Tokyo").
 */
import { CATALOGS, getLocale } from '../../app/i18n';
import type { ChoiceDetails } from '../searchable-select';

/** `zone`'s name of the given kind in `locale`, or nothing where the browser has none. */
function nameOf(zone: string, locale: string, kind: 'longOffset' | 'longGeneric'): string {
  try {
    const parts = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: kind }).formatToParts();
    return parts.find((part) => part.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

export function timeZoneDetails(zone: string): ChoiceDetails {
  const locale = getLocale();
  const offset = nameOf(zone, 'en', 'longOffset').replace(/^GMT$/, 'GMT+00:00').replace('GMT', 'UTC');
  const generic = nameOf(zone, locale, 'longGeneric');
  // Some zones have no name but their offset again ("GMT+03:00").
  const name = /^(GMT|UTC)/.test(generic) ? '' : generic;
  const words = [
    zone.replace(/_/g, ' '),
    offset.replace('UTC', 'GMT').replace(/([+-])0(\d)/, '$1$2'),
    CATALOGS.en[`timezone.alias.${zone}`],
    CATALOGS[locale][`timezone.alias.${zone}`],
  ];
  return { note: [offset, name].filter(Boolean).join(' '), words: words.filter(Boolean).join(' ') };
}
