// SPDX-License-Identifier: MIT
//
// App layer — tokens only the Refrain Sheet application uses, on top of
// foundations.mjs: the canvas (grid and source editors), the hybrid theme,
// the paper look and its colour palettes, document colours, the app type
// scale, sizes, grid geometry and layers.

/* ---------------------------------------------------------------------------
   Canvas colours: [light, dark, description]. The hybrid theme is the
   foundations dark theme for everything else plus these canvas tokens in
   light — the shell goes dark, the document stays on paper.
   ------------------------------------------------------------------------- */
export const canvas = {
  'canvas-bg': ['paper.0', 'ink.950', 'Cell background; also source-editor background'],
  'canvas-row-alt-light': [
    { ref: 'paper.50', alpha: 0.5 },
    { ref: 'ink.900', alpha: 0.5 },
    'Banded rows, light strength (the default); drawn over canvas-bg',
  ],
  'canvas-row-alt': ['paper.50', 'ink.900', 'Banded rows, medium strength (bands are off by default)'],
  'canvas-row-alt-strong': ['paper.100', 'ink.800', 'Banded rows, dark strength'],
  'canvas-header-bg': ['paper.100', 'ink.800', 'Row and column headers'],
  'canvas-header-text': ['ink.500', 'ink.150', ''],
  'canvas-header-selected-bg': ['green.200', 'green.900', 'Header of a selected row/column'],
  'canvas-header-selected-text': ['green.800', 'green.200', ''],
  'canvas-grid': ['paper.200', 'ink.700', 'Grid lines'],
  'canvas-grid-strong': ['paper.200', 'ink.600', 'Header edge lines, and the lines between headers'],
  'canvas-outside': ['paper.400', 'ink.600', 'Area past the last row and column'],
  'canvas-frozen-divider': ['ink.300', 'ink.350', 'Line after frozen rows/columns'],
  'canvas-text': ['ink.900', 'paper.50', 'Cell text in the default style'],
  'canvas-text-muted': ['ink.500', 'ink.150', 'Placeholder and secondary text inside the canvas'],
  'canvas-selection': ['green.50', 'green.900', 'Solid selection fill (single items)'],
  'canvas-range-fill': [
    { ref: 'green.600', alpha: 0.12 },
    { ref: 'green.300', alpha: 0.16 },
    'Selected range: translucent, so user cell fills stay visible',
  ],
  'canvas-selection-border': ['green.600', 'green.300', 'Active cell border, range edge, fill handle'],
  'canvas-focus-ring': ['green.600', 'green.300', 'Focus outline drawn on the canvas'],
  'canvas-find-match': [
    { ref: 'amber.300', alpha: 0.55 },
    { ref: 'amber.700', alpha: 0.55 },
    'Find: every match',
  ],
  'canvas-find-current': ['amber.600', 'amber.300', 'Find: outline of the current match'],
  'canvas-error-text': ['red.700', 'red.300', 'Formula error values (#DIV/0! etc.), bold'],
  'canvas-formula-text': ['green.700', 'green.300', 'Text of a cell whose value is computed'],
  'canvas-formula-mark': ['green.500', 'green.400', 'Formula corner mark (bottom-left)'],
  'canvas-edited-mark': ['amber.600', 'amber.500', 'Edited-cell change bar (inline-start edge)'],
  'canvas-comment-mark': ['blue.600', 'blue.300', 'Comment corner mark (top-right)'],
  'state-added': ['green.100', 'green.900', 'Diff: added'],
  'state-added-text': ['green.800', 'green.200', ''],
  'state-modified': ['amber.100', 'amber.900', 'Diff / unsaved edit: modified'],
  'state-modified-text': ['amber.900', 'amber.300', ''],
  'state-removed': ['red.100', 'red.900', 'Diff: removed'],
  'state-removed-text': ['red.900', 'red.300', ''],
  'state-info': ['blue.100', 'blue.900', ''],
  'state-info-text': ['blue.900', 'blue.300', ''],
  'ref-1': ['blue.600', 'blue.300', 'Formula reference 1 (solid border)'],
  'ref-2': ['violet.600', 'violet.300', 'Formula reference 2 (dashed border)'],
  'ref-3': ['amber.600', 'amber.300', 'Formula reference 3 (dotted border)'],
  'ref-4': ['teal.600', 'teal.300', 'Formula reference 4 (double border)'],
  'ref-1-fill': [{ ref: 'blue.600', alpha: 0.12 }, { ref: 'blue.300', alpha: 0.16 }, ''],
  'ref-2-fill': [{ ref: 'violet.600', alpha: 0.12 }, { ref: 'violet.300', alpha: 0.16 }, ''],
  'ref-3-fill': [{ ref: 'amber.600', alpha: 0.12 }, { ref: 'amber.300', alpha: 0.16 }, ''],
  'ref-4-fill': [{ ref: 'teal.600', alpha: 0.12 }, { ref: 'teal.300', alpha: 0.16 }, ''],
  'syntax-key': ['blue.700', 'blue.300', 'JSON/YAML keys, Markdown link targets'],
  'syntax-string': ['green.700', 'green.300', 'Strings'],
  'syntax-number': ['amber.700', 'amber.300', 'Numbers'],
  'syntax-literal': ['violet.700', 'violet.300', 'true / false / null, function names'],
  'syntax-punct': ['ink.500', 'ink.150', 'Punctuation, comments, Markdown markers'],
};

/* ---------------------------------------------------------------------------
   Surfaces of the shell (D-63): [light, dark, description]. They name what a
   surface is for, so a look can move them without touching a component.
   ------------------------------------------------------------------------- */
export const shell = {
  'bg-shell': ['paper.0', 'ink.800', 'The bars round the sheet: menus, tabs, toolbar, formula bar, status'],
  'bg-shell-hover': ['green.50', 'green.900', 'Hover and open state of a control on a bar'],
  'bg-item-hover': ['green.50', 'green.900', 'Hover and open state of an item in a menu or list'],
  'bg-fill': ['paper.100', 'ink.900', 'A control with no outline: an unchanged setting, a selected category'],
  'border-bar': ['paper.200', 'ink.600', 'Between two bars'],
  'border-shell': ['paper.200', 'ink.600', 'Between the bars and the sheet'],
  'border-float': ['paper.200', 'ink.600', 'Outline of a menu, a small window or a dialog'],
  edge: ['paper.200', 'ink.600', 'Hairline round a raised part (a tab in front, a card, a segment)'],
};

// The shadow a floating part takes, by what it is: [the shared shadow of the
// previous look, role]. The paper look gives them its own layers.
export const shellShadows = {
  'shadow-raise': [null, 'A part on the shell: the tab in front, a card, a button'],
  'shadow-float': ['shadow-md', 'Menus, lists and small windows'],
  'shadow-modal': ['shadow-lg', 'Dialogs'],
  'shadow-frozen-below': [null, 'Below the frozen rows'],
  'shadow-frozen-after': [null, 'After the frozen columns'],
};

/* ---------------------------------------------------------------------------
   The "paper" look (D-63), the default since 3.0.0 (D-69), set with
   data-look="paper": quiet paper-coloured bars, the sheet in white in front of
   them, floating parts set off by a three-layer shadow instead of a rule, and
   the accent only for the selection, the primary button and the brand. Only
   the values that differ from the previous look are listed: [light, dark]. A
   hybrid theme takes the dark shell and the light canvas, as the previous look
   does. The literals move into the palette when this look is the only one.
   ------------------------------------------------------------------------- */
export const paperLook = {
  shell: {
    'bg-page': ['#F7F7F3', 'ink.900'],
    'bg-shell': ['#F7F7F3', 'ink.900'],
    'bg-shell-hover': ['#ECECE6', 'ink.700'],
    'bg-item-hover': ['#F2F2ED', { ref: 'paper.50', alpha: 0.07 }],
    'bg-fill': ['#F2F2ED', { ref: 'paper.50', alpha: 0.07 }],
    // No rule between two bars, and none round a floating part: its shadow has the edge.
    'border-bar': [
      { ref: 'ink.900', alpha: 0 },
      { ref: 'paper.50', alpha: 0 },
    ],
    'border-float': [
      { ref: 'ink.900', alpha: 0 },
      { ref: 'paper.50', alpha: 0 },
    ],
    'border-shell': [
      { ref: 'ink.900', alpha: 0.09 },
      { ref: 'paper.50', alpha: 0.09 },
    ],
    edge: [
      { ref: 'ink.900', alpha: 0.1 },
      { ref: 'paper.50', alpha: 0.13 },
    ],
    'bg-surface': ['paper.0', '#171D26'],
    'bg-raised': ['paper.0', '#1E252E'],
    'bg-hover': ['paper.100', '#2A313B'],
    'border-control': ['ink.300', '#747A83'],
    overlay: [
      { ref: 'ink.900', alpha: 0.28 },
      { ref: 'ink.1000', alpha: 0.55 },
    ],
  },
  canvas: {
    'canvas-bg': ['paper.0', '#10161D'],
    'canvas-outside': ['#ECECE6', '#0A0F15'],
    'canvas-header-bg': ['#F7F7F3', '#171D26'],
    'canvas-header-text': ['ink.400', 'ink.150'],
    'canvas-header-selected-bg': ['#E6EDE1', '#1D2B25'],
    'canvas-grid': ['#E8E8E2', '#1F2630'],
    'canvas-grid-strong': ['#E0E0D9', '#28303A'],
    'canvas-selection': ['#F3F9F1', '#12221B'],
    'canvas-range-fill': ['#E8F4E5', '#16281E'],
    'canvas-formula-text': ['ink.900', 'paper.50'],
  },
  // [x, y, blur, spread, colour, alpha]: the edge, the contact shadow, the
  // ambient shadow. The dark theme's edge is light: a dark one would not show.
  shadows: {
    'shadow-raise': [
      [
        [0, 0, 0, 1, 'ink.900', 0.1],
        [0, 1, 2, 0, 'ink.900', 0.06],
      ],
      [
        [0, 0, 0, 1, 'paper.50', 0.13],
        [0, 1, 2, 0, '#000000', 0.2],
      ],
    ],
    'shadow-float': [
      [
        [0, 0, 0, 1, 'ink.900', 0.09],
        [0, 1, 2, 0, 'ink.900', 0.05],
        [0, 8, 24, -6, 'ink.900', 0.16],
      ],
      [
        [0, 0, 0, 1, 'paper.50', 0.12],
        [0, 1, 2, 0, '#000000', 0.3],
        [0, 10, 28, -6, '#000000', 0.6],
      ],
    ],
    'shadow-modal': [
      [
        [0, 0, 0, 1, 'ink.900', 0.08],
        [0, 2, 6, 0, 'ink.900', 0.06],
        [0, 24, 56, -12, 'ink.900', 0.28],
      ],
      [
        [0, 0, 0, 1, 'paper.50', 0.12],
        [0, 2, 6, 0, '#000000', 0.3],
        [0, 24, 56, -12, '#000000', 0.75],
      ],
    ],
  },
  // Cast on the sheet, so they follow the canvas: light in the hybrid theme.
  canvasShadows: {
    'shadow-frozen-below': [[[0, 3, 6, -2, 'ink.900', 0.2]], [[0, 3, 6, -2, '#000000', 0.6]]],
    'shadow-frozen-after': [[[2, 0, 6, 0, 'ink.900', 0.14]], [[2, 0, 6, 0, '#000000', 0.5]]],
  },
};

/* ---------------------------------------------------------------------------
   Colour palettes (D-71), chosen with data-palette on top of the paper look.
   "calm" is the paper look as it is and has no attribute. A vivid palette is
   one hue: every value below is [lightness, chroma, alpha?] in OKLCH, or a
   colour reference, and the palette's hue is put in. So the palettes differ
   only in hue and all keep the same contrast; the audit checks each of them.
   Colours that carry a meaning (danger, warning, an edited cell, a comment,
   a diff, syntax) never change with the palette.
   ------------------------------------------------------------------------- */
export const palettes = {
  leaf: [148, 'Fresh green'],
  sky: [238, 'Clear blue'],
  violet: [298, 'Violet'],
  azalea: [355, 'Bright pink'],
};
export const vivid = {
  shell: {
    'bg-page': [[0.925, 0.065], [0.27, 0.075]],
    'bg-shell': [[0.925, 0.065], [0.27, 0.075]],
    'bg-shell-hover': [[0.88, 0.095], [0.36, 0.1]],
    'bg-surface': ['paper.0', [0.225, 0.05]],
    'bg-raised': ['paper.0', [0.265, 0.055]],
    'bg-hover': [[0.94, 0.05], [0.35, 0.075]],
    'bg-pressed': [[0.89, 0.085], [0.42, 0.09]],
    'bg-item-hover': [[0.955, 0.04], [0.35, 0.075]],
    'bg-fill': [[0.96, 0.032], [0.325, 0.06]],
    'bg-sunken': [[0.955, 0.032], [0.19, 0.04]],
    'border-default': [[0.875, 0.06], [0.4, 0.07]],
    'border-strong': [[0.79, 0.09], [0.5, 0.08]],
    'border-shell': [[0.45, 0.14, 0.2], [0.85, 0.1, 0.16]],
    'border-control': [[0.57, 0.08], [0.64, 0.08]],
    edge: [[0.45, 0.14, 0.18], [0.85, 0.1, 0.2]],
    'fg-muted': [[0.4, 0.045], [0.79, 0.045]],
    'fg-subtle': [[0.47, 0.055], [0.73, 0.055]],
    accent: [[0.52, 0.21], [0.8, 0.15]],
    'accent-hover': [[0.45, 0.19], [0.87, 0.11]],
    'accent-active': [[0.38, 0.16], [0.92, 0.07]],
    'accent-contrast': ['paper.0', [0.19, 0.05]],
    'accent-subtle': [[0.93, 0.06], [0.34, 0.095]],
    'accent-subtle-text': [[0.35, 0.14], [0.91, 0.075]],
    'accent-text': [[0.45, 0.19], [0.83, 0.13]],
    'focus-ring': [[0.52, 0.21], [0.8, 0.15]],
    link: [[0.45, 0.19], [0.83, 0.13]],
    'link-visited': [[0.35, 0.13], [0.9, 0.08]],
  },
  canvas: {
    'canvas-bg': ['paper.0', [0.17, 0.03]],
    'canvas-row-alt-light': [[0.96, 0.03, 0.5], [0.24, 0.045, 0.5]],
    'canvas-row-alt': [[0.965, 0.03], [0.22, 0.042]],
    'canvas-row-alt-strong': [[0.94, 0.045], [0.26, 0.055]],
    'canvas-outside': [[0.89, 0.085], [0.13, 0.025]],
    'canvas-header-bg': [[0.95, 0.045], [0.235, 0.055]],
    'canvas-header-text': [[0.42, 0.06], [0.79, 0.05]],
    'canvas-header-selected-bg': [[0.86, 0.12], [0.38, 0.11]],
    'canvas-header-selected-text': [[0.32, 0.13], [0.93, 0.07]],
    'canvas-grid': [[0.92, 0.022], [0.27, 0.035]],
    'canvas-grid-strong': [[0.86, 0.055], [0.33, 0.05]],
    'canvas-selection': [[0.955, 0.045], [0.28, 0.07]],
    'canvas-range-fill': [[0.935, 0.062], [0.3, 0.08]],
    'canvas-selection-border': [[0.53, 0.22], [0.8, 0.16]],
    'canvas-focus-ring': [[0.53, 0.22], [0.8, 0.16]],
  },
};

/* ---------------------------------------------------------------------------
   Document colours — theme-independent. Colours a user puts into a document
   are data: 9 hues x 7 steps in OKLCH (steps share lightness), plus white
   and black, and the defaults for new conditional formats.
   ------------------------------------------------------------------------- */
export const swatches = {
  steps: [
    [1, 0.965, 0.03],
    [2, 0.905, 0.06],
    [3, 0.8, 0.1],
    [4, 0.69, 0.13],
    [5, 0.58, 0.15],
    [6, 0.46, 0.13],
    [7, 0.33, 0.09],
  ],
  hues: {
    gray: [256, 0.012],
    red: [27, null],
    orange: [55, null],
    yellow: [95, null],
    green: [150, null],
    teal: [195, null],
    blue: [252, null],
    violet: [300, null],
    pink: [350, null],
  },
  conditional: {
    'cf-highlight-bg': 'red.100',
    'cf-highlight-text': 'red.900',
    'cf-scale-min': 'paper.0',
    'cf-scale-mid': 'amber.100',
    'cf-scale-max': 'green.300',
  },
};

/* ---------------------------------------------------------------------------
   App type scale: [name, px, line-height px, weight, role, touch px, touch
   line-height px]. 12px is the floor for every script (foundations
   --text-min); cells stay at the app's established 12px x zoom (see grid
   below), so the body text of a menu or a panel is one step above them (D-72).
   Touch: larger for arm's-length reading, and 16px in a field (iOS Safari
   zooms on focus below that).
   ------------------------------------------------------------------------- */
export const typeScale = [
  ['caption', 12, 16, 400, 'Status bar, helper text, tooltips, shortcut hints, counters', 14, 20],
  ['body', 13, 20, 400, 'Default UI text: menus, buttons, inputs, tabs, dialog and panel content', 16, 24],
  ['title', 15, 22, 700, 'Dialog, panel and section titles', 18, 28],
  ['heading', 20, 28, 700, 'Welcome screen and empty-state headings', 22, 32],
];

/* ---------------------------------------------------------------------------
   Sizes of bars, controls and fields: [fine px, coarse px, description].
   One set for each pointer (D-70). A bar is its control plus 4px. A mouse
   needs at least --target-min (24px, WCAG 2.5.8); touch sits below the 44px
   touch size so a phone shows more rows.
   ------------------------------------------------------------------------- */
export const sizes = {
  'bar-h': [32, 40, 'Menu bar, tab row, formula bar, sheet strip (= control-h + 4px)'],
  'statusbar-h': [24, 36, 'Status bar'],
  'control-h': [28, 36, 'Inline controls in bars and menus, menu items, tabs, list rows'],
  'field-h': [32, 40, 'Buttons and fields in dialogs and panels'],
  inset: [12, null, 'Block (top and bottom) padding of panels, dialogs, popovers'],
  'stack-gap': [12, null, 'Vertical gap between fields in a form (D-48)'],
  'section-gap': [16, null, 'Vertical gap between form sections; a rule sits in it (D-48)'],
};

// Inline padding, the same for every pointer: [name, px, description].
export const inline = [
  ['control-px', 8, 'Horizontal padding of controls and menu items'],
  ['inset-inline', 16, 'Side padding of dialogs and panels'],
];

/* ---------------------------------------------------------------------------
   Layout of dialogs and panels (D-47 to D-50): the same for every pointer.
   [name, px, description].
   ------------------------------------------------------------------------- */
export const layout = [
  ['label-gap', 4, 'Between a field label and its control, and between the control and its hint'],
  ['field-col-gap', 12, 'Between fields placed side by side'],
  ['button-gap', 8, 'Between buttons in a footer or a button row'],
  ['button-min-w', 80, 'Minimum width of a dialog or panel button with a text label'],
  ['dialog-w-sm', 360, 'Small dialog: a confirmation or one short input'],
  ['dialog-w-md', 480, 'Medium dialog (default): a form of a few fields'],
  ['dialog-w-lg', 640, 'Large dialog: a list, a table or a long form'],
  ['panel-w', 380, 'Default width of a docked side panel (the person can resize it)'],
];

/* ---------------------------------------------------------------------------
   Grid geometry: px multiplied by --sheet-zoom. These are the app's
   established defaults; changing them changes saved layouts' fit.
   ------------------------------------------------------------------------- */
export const grid = [
  ['grid-font-size', 12, 'Cell and header text at 100% zoom'],
  ['grid-row-h', 24, 'Default row height (1px line included)'],
  ['grid-col-w', 104, 'Default column width'],
  ['grid-header-h', 24, 'Column-header row'],
  ['grid-rowhead-min-w', 40, 'Row-number column minimum width'],
  ['grid-cell-px', 6, 'Horizontal cell padding'],
  ['grid-fill-handle', 8, 'Fill handle square'],
  ['grid-mark', 6, 'Comment corner mark'],
];

export const radiusApp = [['cell', 0, 'Grid cells and headers — data is square']];

export const layers = [
  ['z-base', 0, 'Document flow'],
  ['z-raised', 10, 'Sticky headers inside one scroll area'],
  ['z-panel', 100, 'Docked side panels, floating non-modal dialogs'],
  ['z-popover', 120, 'Autocomplete, pickers, filter popovers'],
  ['z-menu', 150, 'Menu-bar drop-downs and context menus'],
  ['z-submenu', 160, 'Submenus'],
  ['z-modal', 200, 'Modal dialog and its scrim; the file-drop target'],
  ['z-overlay', 250, 'Blocking overlays: loading (above a file drop)'],
  ['z-toast', 300, 'Toasts'],
  ['z-tooltip', 400, 'Tooltips'],
];

// Canvas and shell-surface pairs, checked in light, dark and hybrid, in the
// previous look, in the paper look and in each of its palettes.
export const contrastPairs = [
  ['fg-default', 'bg-shell', 4.5, 'Text on a bar'],
  ['fg-muted', 'bg-shell', 4.5, 'Secondary text on a bar'],
  ['fg-muted', 'bg-shell-hover', 4.5, 'Secondary text on a hovered bar control'],
  ['accent-text', 'bg-shell', 4.5, 'Accent text on a bar'],
  ['danger-text', 'bg-shell', 4.5, 'Error text on a bar'],
  ['fg-muted', 'bg-fill over bg-raised', 4.5, 'An unchanged setting'],
  ['canvas-text', 'canvas-bg', 4.5, 'Cell text'],
  ['canvas-text', 'canvas-row-alt-light over canvas-bg', 4.5, 'Cell text on a light banded row'],
  ['canvas-text', 'canvas-row-alt', 4.5, 'Cell text on a banded row'],
  ['canvas-text', 'canvas-row-alt-strong', 4.5, 'Cell text on a dark banded row'],
  ['canvas-text', 'canvas-selection', 4.5, 'Cell text on a solid selection'],
  ['canvas-text', 'canvas-range-fill over canvas-bg', 4.5, 'Cell text inside a selection'],
  ['canvas-text', 'canvas-find-match over canvas-bg', 4.5, 'Cell text in a find match'],
  ['canvas-text', 'state-modified', 4.5, 'Default text on an edited cell'],
  ['canvas-text-muted', 'canvas-bg', 4.5, 'Muted text in the canvas'],
  ['canvas-header-text', 'canvas-header-bg', 4.5, 'Row/column header label'],
  ['canvas-header-selected-text', 'canvas-header-selected-bg', 4.5, 'Selected header label'],
  ['canvas-error-text', 'canvas-bg', 4.5, 'Formula error value'],
  ['canvas-formula-text', 'canvas-bg', 4.5, 'Computed value'],
  ['canvas-formula-text', 'canvas-range-fill over canvas-bg', 4.5, 'Computed value inside a selection'],
  ['state-added-text', 'state-added', 4.5, 'Added cell'],
  ['state-modified-text', 'state-modified', 4.5, 'Modified cell'],
  ['state-removed-text', 'state-removed', 4.5, 'Removed cell'],
  ['state-info-text', 'state-info', 4.5, 'Info cell'],
  ['syntax-key', 'canvas-bg', 4.5, 'Syntax: key'],
  ['syntax-string', 'canvas-bg', 4.5, 'Syntax: string'],
  ['syntax-number', 'canvas-bg', 4.5, 'Syntax: number'],
  ['syntax-literal', 'canvas-bg', 4.5, 'Syntax: literal'],
  ['syntax-punct', 'canvas-bg', 4.5, 'Syntax: punctuation'],
  ['canvas-selection-border', 'canvas-bg', 3, 'Active cell border'],
  ['canvas-focus-ring', 'canvas-bg', 3, 'Focus ring on the canvas'],
  ['canvas-find-current', 'canvas-bg', 3, 'Current find match outline'],
  ['canvas-edited-mark', 'canvas-bg', 3, 'Edited-cell change bar'],
  ['canvas-edited-mark', 'state-modified', 3, 'Change bar on its own edited-cell fill'],
  ['canvas-comment-mark', 'canvas-bg', 3, 'Comment mark'],
  ['canvas-formula-mark', 'canvas-bg', 3, 'Formula mark'],
  ['canvas-frozen-divider', 'canvas-bg', 3, 'Frozen-pane divider'],
  ['ref-1', 'canvas-bg', 3, 'Formula reference 1'],
  ['ref-2', 'canvas-bg', 3, 'Formula reference 2'],
  ['ref-3', 'canvas-bg', 3, 'Formula reference 3'],
  ['ref-4', 'canvas-bg', 3, 'Formula reference 4'],
];
