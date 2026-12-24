// SPDX-License-Identifier: MIT
/** Conditional formats of every kind, as an `.xlsx` file can hold them. */
import type {
  CellConditionalFormat,
  ConditionalFormatRule,
  ConditionalStyle,
  DataBarRule,
  StyledRule,
} from '../../src/core/workbook/conditional/rule';

const RED: ConditionalStyle = { textColor: '#9c0006', backgroundColor: '#ffc7ce' };

const LOOKS: ConditionalStyle[] = [
  RED,
  { bold: true, italic: false, strike: true },
  { underline: true, doubleUnderline: true, borderTop: '#ff0000', borderBottom: '#00ff00' },
  { fillPattern: 'lightGrid', patternColor: '#112233', backgroundColor: '#ffffff' },
  { numberFormat: { kind: 'number', decimals: 1, thousands: false, code: '0.0" kg"' } },
  {
    backgroundColor: '#ffffff',
    fillGradient: {
      angle: 90,
      stops: [
        { at: 0, color: '#ffffff' },
        { at: 1, color: '#4472c4' },
      ],
    },
  },
  {},
];

type Unstyled = StyledRule extends infer R
  ? R extends { style: unknown }
    ? Omit<R, 'style'>
    : never
  : never;

const CONDITIONS: Unstyled[] = [
  { kind: 'compare', operator: 'greaterThan', value1: '5' },
  { kind: 'compare', operator: 'lessThanOrEqual', value1: '=$D$1+B1' },
  { kind: 'compare', operator: 'notBetween', value1: '-1.5', value2: '=B$1' },
  { kind: 'compare', operator: 'equal', value1: 'yes' },
  { kind: 'compare', operator: 'notEqual', value1: 'TRUE' },
  { kind: 'compare', operator: 'greaterThanOrEqual', value1: '5', numbersOnly: true },
  { kind: 'compare', operator: 'between', value1: '1', value2: '5', numbersOnly: true },
  { kind: 'compare', operator: 'notBetween', value1: '1', value2: '5', numbersOnly: true },
  { kind: 'compare', operator: 'lessThan', value1: '=$D$1', numbersOnly: true },
  { kind: 'text', operator: 'contains', text: 'say "a"' },
  { kind: 'text', operator: 'notContains', text: '5*' },
  { kind: 'text', operator: 'beginsWith', text: 'x' },
  { kind: 'text', operator: 'endsWith', text: '=" "' },
  { kind: 'text', operator: 'endsWith', text: '=$D$1' },
  ...(['blank', 'notBlank', 'error', 'notError'] as const).map(
    (holds) => ({ kind: 'content', holds }) as const,
  ),
  { kind: 'period', period: 'last7Days' },
  { kind: 'period', period: 'nextMonth' },
  { kind: 'repeat', which: 'duplicate' },
  { kind: 'repeat', which: 'unique' },
  { kind: 'rank', from: 'top', count: 10 },
  { kind: 'rank', from: 'bottom', count: 25, percent: true },
  { kind: 'average', side: 'above' },
  { kind: 'average', side: 'below', equal: true },
  { kind: 'average', side: 'above', deviations: 2 },
  { kind: 'formula', formula: '=AND($B1>1,C1="x")' },
  // Another worksheet, which only the settings of later versions may name.
  { kind: 'compare', operator: 'greaterThan', value1: "='Other one'!$A$1" },
  { kind: 'formula', formula: "=COUNTIF('Other one'!$A$1:$A$9,B1)>0" },
];

const bar = (more: Partial<DataBarRule>): DataBarRule => ({
  kind: 'dataBar',
  min: { type: 'min' },
  max: { type: 'max' },
  color: '#638ec6',
  ...more,
});

const SCALES: ConditionalFormatRule[] = [
  {
    kind: 'colorScale',
    stops: [
      { type: 'min', color: '#f8696b' },
      { type: 'percentile', value: '50', color: '#ffeb84' },
      { type: 'max', color: '#63be7b' },
    ],
  },
  {
    kind: 'colorScale',
    stops: [
      { type: 'number', value: '-5', color: '#ffffff' },
      { type: 'formula', value: '=$D$1', color: '#ff0000' },
    ],
  },
  {
    kind: 'colorScale',
    stops: [
      { type: 'formula', value: "='Other one'!$A$1", color: '#ffffff' },
      { type: 'percent', value: '90', color: '#ff0000' },
    ],
  },
  bar({ gradient: true, axis: 'none', shortest: 10, longest: 90 }),
  bar({ min: { type: 'auto' }, max: { type: 'auto' }, gradient: true, negativeColor: '#ff0000' }),
  bar({
    ...{ min: { type: 'number', value: '-10' }, max: { type: 'percent', value: '80' }, barOnly: true },
    ...{ border: '#111111', negativeColor: '#222222', negativeBorder: '#333333', axisColor: '#444444' },
    ...{ axis: 'middle', fromRight: true, shortest: 5, longest: 95 },
  }),
  bar({ max: { type: 'formula', value: "='Other one'!$A$1" } }),
  {
    kind: 'iconSet',
    set: '3TrafficLights1',
    limits: [
      { type: 'percent', value: '33' },
      { type: 'percent', value: '67' },
    ],
  },
  {
    kind: 'iconSet',
    set: '5Arrows',
    limits: [
      { type: 'number', value: '1', above: true },
      { type: 'number', value: '2' },
      { type: 'formula', value: '=$D$1' },
      { type: 'percentile', value: '90' },
    ],
    reverse: true,
    iconOnly: true,
  },
  {
    kind: 'iconSet',
    set: '3Stars',
    limits: [
      { type: 'percent', value: '33' },
      { type: 'percent', value: '67', above: true },
    ],
  },
  {
    kind: 'iconSet',
    set: '3Arrows',
    limits: [
      { type: 'percent', value: '33' },
      { type: 'percent', value: '67' },
    ],
    icons: [null, { set: '4RedToBlack', index: 1 }, { set: '5Boxes', index: 4 }],
  },
];

/** One rule of each kind for the cells from B1 on, on a sheet of at least 8 rows and 5 columns. */
export function everyRule(): CellConditionalFormat[] {
  const areas = [
    { top: 2, left: 1, bottom: 6, right: 1 },
    { top: 0, left: 2, bottom: 0, right: 3 },
  ];
  const styled = CONDITIONS.map((rule, i) => ({ ...rule, style: LOOKS[i % LOOKS.length] }) as StyledRule);
  return [...styled, ...SCALES].map((rule, i) => {
    const box = { top: 0, left: 1, bottom: 6, right: 3 };
    return {
      ...box,
      ...(i % 3 === 1 ? { areas } : {}),
      ...(i % 4 === 0 && 'style' in rule ? { stop: true } : {}),
      rule,
    };
  });
}
