// SPDX-License-Identifier: MIT
/**
 * The workbook around the worksheets of an `.xlsx` file being written: their
 * names and order, the shared text and styles, and defined names.
 */
import { newXlsxSheet, newXlsxStrings } from '../../../csv/engine';
import { sliceTimer } from '../../../scheduler';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { Area } from '../area';
import { PackageWriter } from './package';
import { SharedStrings, STRINGS_HEAD } from './shared-strings';
import { CoreSheetWriter } from './sheet-core';
import { absoluteArea, ColumnWidths, FONT_SIZE, type SheetOutput } from '../sheet/frame';
import { SheetWriter } from './sheet';
import { digitWidth } from '../sizes';
import { type SheetDefaults, StyleTable } from './styles';
import { escapeXml, RELATIONSHIP_NS, SPREADSHEET_NS, tag } from '../xml';
import type { PackedPart } from '../zip';

const WORKBOOK = 'xl/workbook.xml';
const FORBIDDEN_IN_NAMES = /[[\]:*?/\\]/g;
const MAX_NAME_LENGTH = 31;

/**
 * `names` as the format allows them: at most 31 characters, none of
 * `[ ] : * ? / \`, no apostrophe at either end, and no two the same, nor
 * one that is among `others`.
 */
export function fileSheetNames(names: readonly string[], others: readonly string[] = []): string[] {
  // A name kept as it is comes before a changed one that would take it.
  const cleaned = names.map((name, i) => {
    const cut = name.replace(FORBIDDEN_IN_NAMES, '_').replace(/^'|'$/g, '_').slice(0, MAX_NAME_LENGTH);
    return cut.trim() === '' || cut.toLowerCase() === 'history' ? `Sheet${i + 1}` : cut;
  });
  const taken = new Set(others.map((name) => name.toLowerCase()));
  return cleaned.map((base) => {
    let candidate = base;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
      const mark = ` (${n})`;
      candidate = base.slice(0, MAX_NAME_LENGTH - mark.length) + mark;
    }
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/** The one kind of cell metadata written: a formula whose result spills over the cells beside it. */
const METADATA =
  `<metadata xmlns="${SPREADSHEET_NS}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">` +
  '<metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" ' +
  'pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" ' +
  'coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst>' +
  '<ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/>' +
  '</ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>';

export class WorkbookWriter {
  readonly pack = new PackageWriter();
  /** The cells' text: in the Rust core, or here where it cannot run. */
  private readonly coreStrings = newXlsxStrings();
  private readonly strings = new SharedStrings();
  /** What the core holds for this file. */
  private readonly held: Array<{ free(): void }> = this.coreStrings ? [this.coreStrings] : [];
  readonly styles: StyleTable;
  /** The width of a digit in the default font, px. */
  readonly digit: number;
  /** Set when a worksheet has a formula that spills. */
  hasSpills = false;
  private readonly definedNames: string[] = [];

  constructor(
    /** The worksheets' names in the file, in order. */
    readonly names: readonly string[],
    font: string,
    private readonly language: DisplayLanguageId,
  ) {
    this.styles = new StyleTable({ name: font, size: FONT_SIZE }, language);
    this.digit = digitWidth(font, FONT_SIZE);
    // The worksheets' relationships come first, so theirs are rId1, rId2, … like their ids.
    names.forEach((_, i) => this.pack.relate(WORKBOOK, 'worksheet', this.pathOf(i)));
  }

  /** The part of worksheet `index`. */
  pathOf(index: number): string {
    return `xl/worksheets/sheet${index + 1}.xml`;
  }

  /** A writer for one worksheet; `colWidths` are the app's, px. */
  sheet(defaults: SheetDefaults, colWidths: readonly number[]): SheetOutput {
    const { coreStrings, styles, language } = this;
    const widths = new ColumnWidths(colWidths, this.digit);
    const core = newXlsxSheet(widths.rooms(), widths.room(colWidths.length));
    if (!core || !coreStrings) {
      return new SheetWriter(defaults, this.strings, styles, widths, language);
    }
    this.held.push(core);
    return new CoreSheetWriter(core, coreStrings, defaults, styles, widths, language);
  }

  /** Give back the memory the Rust core holds for the file, finished or not. */
  dispose(): void {
    this.held.splice(0).forEach((part) => part.free());
  }

  /** Name an area of worksheet `index` (`_xlnm.Print_Area`) for that worksheet alone. */
  name(name: string, index: number, area: Area, hidden = false): void {
    this.nameFormula(name, index, absoluteArea(this.names[index], area), hidden);
  }

  /** {@link name} for what `formula` says. */
  nameFormula(name: string, index: number, formula: string, hidden = false): void {
    this.definedNames.push(tag('definedName', { name, localSheetId: index, hidden }, escapeXml(formula)));
  }

  /** The finished file, opening on worksheet `active`; `hidden` tells the worksheets that are not shown. */
  async finish(active: number, hidden: readonly boolean[] = []): Promise<Uint8Array> {
    const { pack, names, definedNames } = this;
    const sheets = names.map((name, i) =>
      tag('sheet', { name, sheetId: i + 1, state: hidden[i] ? 'hidden' : undefined, 'r:id': `rId${i + 1}` }),
    );
    pack.relate('', 'officeDocument', WORKBOOK);
    pack.add(
      WORKBOOK,
      'officeDocument',
      `<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}"><workbookPr/>` +
        `<bookViews>${tag('workbookView', { activeTab: active })}</bookViews><sheets>${sheets.join('')}</sheets>` +
        (definedNames.length > 0 ? `<definedNames>${definedNames.join('')}</definedNames>` : '') +
        // The stored results are the app's; the application opening the file works out its own.
        '<calcPr fullCalcOnLoad="1"/></workbook>',
    );
    pack.relate(WORKBOOK, 'styles', 'xl/styles.xml');
    pack.add('xl/styles.xml', 'styles', this.styles.xml());
    const strings = await this.stringsPart();
    if (strings) {
      pack.relate(WORKBOOK, 'sharedStrings', 'xl/sharedStrings.xml');
      pack.add('xl/sharedStrings.xml', 'sharedStrings', strings);
    }
    if (this.hasSpills) {
      pack.relate(WORKBOOK, 'sheetMetadata', 'xl/metadata.xml');
      pack.add('xl/metadata.xml', 'sheetMetadata', METADATA);
    }
    return pack.zip();
  }

  /** The cells' text, or null when no cell has any. */
  private async stringsPart(): Promise<Uint8Array | PackedPart | null> {
    const { coreStrings: core, strings } = this;
    if (!core) {
      return strings.isEmpty ? null : strings.bytes();
    }
    if (core.isEmpty()) {
      return null;
    }
    const pause = sliceTimer();
    const pieces: Uint8Array[] = [];
    for (let more = true; more;) {
      more = core.write();
      pieces.push(core.take());
      await pause();
    }
    return { pieces: [core.head(STRINGS_HEAD), ...pieces], size: core.size(), crc: core.crc() >>> 0 };
  }
}
