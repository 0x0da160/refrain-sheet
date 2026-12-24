// SPDX-License-Identifier: MIT
/**
 * The key above the sheet while View > Color by Type is on: which color and
 * icon stands for which type, and the button that turns the colors off. It
 * shows as long as they do, for they hide the fill colors of the cells.
 */
import { EyeOff, Palette } from 'lucide';
import { t } from '../../app/i18n';
import type { AppState } from '../../app/state';
import { showsTypeColors } from '../../app/state/view-layers';
import { CELL_TYPES } from '../../core/workbook/cell/types';
import { CELL_TYPE_ICONS, cellTypeName } from '../cell-type-icons';
import { type Banner, buildBanner } from '../components/banner';
import { el } from '../dom';
import { createIcon } from '../icon';

export class TypeColorsBanner {
  readonly element: HTMLElement;
  private readonly banner: Banner;
  private readonly key = el('ul', { className: 'type-key' });

  /** `turnOff` runs the command that turns the colors off (`view.typeColors`). */
  constructor(
    private readonly state: AppState,
    turnOff: () => void,
  ) {
    this.banner = buildBanner({
      className: 'type-colors-banner',
      icon: Palette,
      actionIcon: EyeOff,
      onAction: turnOff,
    });
    this.banner.hint.before(this.key);
    this.element = this.banner.element;
  }

  render(): void {
    const tab = this.state.activeTab;
    if (!tab || !showsTypeColors(tab.doc)) {
      this.banner.show(null);
      return;
    }
    this.key.replaceChildren(
      ...CELL_TYPES.map((type) =>
        el('li', { className: 'type-key-item', attrs: { 'data-celltype': type } }, [
          createIcon(CELL_TYPE_ICONS[type], 'cell-type-icon', 12),
          el('span', { text: cellTypeName(type) }),
        ]),
      ),
    );
    this.banner.show({
      title: t('typeColors.title'),
      hint: t('typeColors.hint'),
      action: t('typeColors.off'),
      actionTitle: t('typeColors.offTooltip'),
    });
  }
}
