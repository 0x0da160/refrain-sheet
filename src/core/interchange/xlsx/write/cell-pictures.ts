// SPDX-License-Identifier: MIT
/**
 * The pictures in cells of the `.xlsx` file being written. Such a cell holds
 * `#VALUE!` for older applications and says by its `vm` which picture it
 * stands for; `../read/rich-values.ts` tells the way from there.
 */
import { valuePicture } from '../../../formula/picture-value';
import type { FormulaValue } from '../../../formula/value';
import { attrs, escapeXString, RELATIONSHIP_NS, SPREADSHEET_NS, tag } from '../xml';
import type { PackageWriter } from './package';

const RICH_DATA_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata';
const RICH_DATA_2_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata2';
const RICH_VALUE_REL_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel';
const DYNAMIC_ARRAY_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray';

/** The picture was placed by a person, and described where it has a text. */
const PLACED = 5;

const STRUCTURES =
  `<rvStructures xmlns="${RICH_DATA_NS}" count="2">` +
  '<s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/></s>' +
  '<s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/><k n="Text" t="s"/></s>' +
  '</rvStructures>';

/** What applications may leave out or need not compare, of the values of any type. */
const VALUE_TYPES =
  `<rvTypesInfo xmlns="${RICH_DATA_2_NS}"><global><keyFlags>` +
  '<key name="_Self"><flag name="ExcludeFromFile" value="1"/><flag name="ExcludeFromCalcComparison" value="1"/></key>' +
  [
    ...['_DisplayString', '_Flags', '_Format', '_SubLabel', '_Attribution', '_Icon', '_Display'],
    ...['_CanonicalPropertyNames', '_ClassificationId'],
  ]
    .map((name) => `<key name="${name}"><flag name="ExcludeFromCalcComparison" value="1"/></key>`)
    .join('') +
  '</keyFlags></global></rvTypesInfo>';

export class CellPictures {
  /** The part of each picture that may be in a cell, by its id. */
  private readonly parts = new Map<string, string>();
  /** The parts in use, in the order the file lists them. */
  private readonly listed: string[] = [];
  /** The place in the file of each picture with its text. */
  private readonly numbers = new Map<string, number>();
  private readonly values: string[] = [];

  /** Have cells show the picture `id`, which is at `part` in the file. */
  add(id: string, part: string): void {
    this.parts.set(id, part);
  }

  get isEmpty(): boolean {
    return this.values.length === 0;
  }

  /** The `vm` of a cell with this value, or undefined when it stands for no picture of the file. */
  numberOf(value: FormulaValue): number | undefined {
    const id = this.parts.size > 0 ? valuePicture(value) : null;
    const part = id === null ? undefined : this.parts.get(id);
    if (part === undefined || value.type !== 'string') {
      return undefined;
    }
    const key = `${part} ${value.value}`;
    let number = this.numbers.get(key);
    if (number === undefined) {
      const at = this.listed.includes(part) ? this.listed.indexOf(part) : this.listed.push(part) - 1;
      const text = value.value === '' ? '' : `<v>${escapeXString(value.value)}</v>`;
      number = this.values.push(`<rv s="${text ? 1 : 0}"><v>${at}</v><v>${PLACED}</v>${text}</rv>`);
      this.numbers.set(key, number);
    }
    return number;
  }

  /** Add the parts that say which pictures the cells of the workbook part `from` stand for. */
  write(pack: PackageWriter, from: string): void {
    const relations = 'xl/richData/richValueRel.xml';
    const rels = this.listed.map(
      (part) => `<rel${attrs({ 'r:id': pack.relate(relations, 'image', part) })}/>`,
    );
    const parts = [
      [
        'richValueRel',
        relations,
        `<richValueRels xmlns="${RICH_VALUE_REL_NS}" xmlns:r="${RELATIONSHIP_NS}">${rels.join('')}</richValueRels>`,
      ],
      [
        'rdRichValue',
        'xl/richData/rdrichvalue.xml',
        `<rvData xmlns="${RICH_DATA_NS}" count="${this.values.length}">${this.values.join('')}</rvData>`,
      ],
      ['rdRichValueStructure', 'xl/richData/rdrichvaluestructure.xml', STRUCTURES],
      ['rdRichValueTypes', 'xl/richData/rdRichValueTypes.xml', VALUE_TYPES],
    ] as const;
    for (const [type, path, xml] of parts) {
      pack.relate(from, type, path);
      pack.add(path, type, xml);
    }
  }

  /** The metadata part: formulas whose results spill over the cells beside them, when there are any, and the pictures. */
  metadata(spills: boolean): string {
    const kinds = [...(spills ? [SPILLS] : []), ...(this.isEmpty ? [] : [this.pictureKind(spills ? 2 : 1)])];
    const all = (part: (kind: MetadataKind) => string): string => kinds.map(part).join('');
    return (
      `<metadata xmlns="${SPREADSHEET_NS}" xmlns:xlrd="${RICH_DATA_NS}" xmlns:xda="${DYNAMIC_ARRAY_NS}">` +
      `<metadataTypes count="${kinds.length}">${all(({ name, cell }) =>
        tag('metadataType', { name, ...EVERY_CHANGE, cellMeta: cell }),
      )}</metadataTypes>` +
      `${all(({ name, future }) => tag('futureMetadata', { name, count: future.length }, future.join('')))}` +
      `${all(({ cells }) => cells)}</metadata>`
    );
  }

  private pictureKind(type: number): MetadataKind {
    const places = this.values.map((_, i) => i);
    return {
      name: 'XLRICHVALUE',
      cell: false,
      future: places.map(
        (i) =>
          `<bk><extLst><ext uri="{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}"><xlrd:rvb i="${i}"/></ext></extLst></bk>`,
      ),
      cells:
        `<valueMetadata count="${places.length}">` +
        `${places.map((i) => `<bk><rc t="${type}" v="${i}"/></bk>`).join('')}</valueMetadata>`,
    };
  }
}

interface MetadataKind {
  name: string;
  /** It belongs to the cell and not to its value. */
  cell: boolean;
  future: string[];
  cells: string;
}

/** What is done to a cell keeps its metadata, or takes it along. */
const EVERY_CHANGE = {
  minSupportedVersion: 120000,
  ...{ copy: 1, pasteAll: 1, pasteValues: 1, merge: 1, splitFirst: 1, rowColShift: 1 },
  ...{ clearFormats: 1, clearComments: 1, assign: 1, coerce: 1 },
};

const SPILLS: MetadataKind = {
  name: 'XLDAPR',
  cell: true,
  future: [
    '<bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}">' +
      '<xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk>',
  ],
  cells: '<cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>',
};
