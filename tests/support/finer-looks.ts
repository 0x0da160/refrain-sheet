// SPDX-License-Identifier: MIT
import type { CellStyle } from '../../src/core/workbook/cell/style';

/** One cell style for each of the looks that came with spreadsheet files, to be written and read back. */
export const FINER_LOOKS: readonly CellStyle[] = [
  { strike: true },
  { underline: true, doubleUnderline: true, script: 'super' },
  { script: 'sub' },
  { backgroundColor: '#ffffff', fillPattern: 'darkTrellis', patternColor: '#112233' },
  {
    backgroundColor: '#ff0000',
    fillGradient: {
      angle: 45,
      stops: [
        { at: 0, color: '#ff0000' },
        { at: 0.5, color: '#00ff00' },
        { at: 1, color: '#0000ff' },
      ],
    },
  },
  {
    backgroundColor: '#ff0000',
    fillGradient: {
      center: { x: 0, y: 0.5 },
      stops: [
        { at: 0, color: '#ff0000' },
        { at: 1, color: '#0000ff' },
      ],
    },
  },
  { borderTop: '#000000', borderTopStyle: 'dashed', borderTopDash: 'dashDotDot' },
  { borderLeft: '#000000', borderLeftStyle: 'dotted', borderLeftDash: 'hair' },
  {
    borderBottom: '#000000',
    borderBottomStyle: 'dashed',
    borderBottomWidth: 'medium',
    borderBottomDash: 'slantDashDot',
  },
  { borderDiagonal: '#123456', diagonal: 'both' },
  {
    borderDiagonal: '#123456',
    borderDiagonalStyle: 'dashed',
    borderDiagonalWidth: 'medium',
    borderDiagonalDash: 'dashDot',
    diagonal: 'down',
  },
  { wrap: true },
  { shrink: true },
  { horizontalAlign: 'right', indent: 3 },
  { rotation: 45 },
  { rotation: -90 },
  { rotation: 'stacked' },
  { horizontalAlign: 'center', spread: 'across' },
  { horizontalAlign: 'left', spread: 'fill' },
  { horizontalAlign: 'left', spread: 'justify' },
  { horizontalAlign: 'center', spread: 'distributed', indent: 2 },
];
