// SPDX-License-Identifier: MIT
//
// App layer — tokens only the Refrain Sheet application uses, on top of
// foundations.mjs: the canvas (grid and source editors), the hybrid theme, the
// shell's surfaces and elevation, document colours, the app type scale, sizes,
// states, grid geometry and layers.

/* ---------------------------------------------------------------------------
   Canvas colours: [light, dark, description]. The hybrid theme is the
   foundations dark theme for everything else plus these canvas tokens in
   light — the shell goes dark, the document stays on paper.
   ------------------------------------------------------------------------- */
export const canvas = {
  'canvas-bg': ['paper.0', 'ink.925', 'Cell background; also source-editor background'],
  'canvas-row-alt-light': [
    { ref: 'paper.50', alpha: 0.5 },
    { ref: 'ink.900', alpha: 0.5 },
    'Banded rows, light strength (the default); drawn over canvas-bg',
  ],
  'canvas-row-alt': ['paper.50', 'ink.900', 'Banded rows, medium strength (bands are off by default)'],
  'canvas-row-alt-strong': ['paper.100', 'ink.800', 'Banded rows, dark strength'],
  'canvas-header-bg': ['paper.25', 'ink.850', 'Row and column headers'],
  'canvas-header-text': ['ink.400', 'ink.150', ''],
  'canvas-header-selected-bg': ['moss.100', 'moss.800', 'Header of a selected row/column'],
  'canvas-header-selected-text': ['green.800', 'green.200', ''],
  'canvas-grid': ['paper.150', 'ink.750', 'Grid lines'],
  'canvas-grid-strong': ['paper.200', 'ink.650', 'Header edge lines, and the lines between headers'],
  'canvas-heading-bg': ['paper.75', 'ink.800', 'The row of a file that names its columns (D-110)'],
  'canvas-heading-rule': ['ink.300', 'ink.350', 'The line under that row'],
  'canvas-outside': ['paper.100', 'ink.950', 'Area past the last row and column'],
  'canvas-frozen-divider': ['ink.300', 'ink.350', 'Line after frozen rows/columns'],
  'canvas-text': ['ink.900', 'paper.50', 'Cell text in the default style'],
  'canvas-text-muted': ['ink.500', 'ink.150', 'Placeholder and secondary text inside the canvas'],
  'canvas-selection': ['green.25', 'moss.900', 'Solid selection fill (single items)'],
  'canvas-range-fill': ['green.75', 'moss.850', 'Selected range'],
  'canvas-selection-border': ['green.600', 'green.300', 'Active cell border, range edge, fill handle'],
  'canvas-focus-ring': ['green.600', 'green.300', 'Focus outline drawn on the canvas'],
  'canvas-find-match': [
    { ref: 'amber.300', alpha: 0.55 },
    { ref: 'amber.700', alpha: 0.55 },
    'Find: every match',
  ],
  'canvas-find-current': ['amber.600', 'amber.300', 'Find: outline of the current match'],
  'canvas-error-text': ['red.700', 'red.300', 'Formula error values (#DIV/0! etc.), bold'],
  'canvas-formula-text': ['ink.900', 'paper.50', 'Text of a cell whose value is computed: the mark says it, not the colour'],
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
  'type-number': ['blue.600', 'blue.300', 'Cell type: a number'],
  'type-date': ['amber.600', 'amber.300', 'Cell type: a date or a time'],
  'type-text': ['teal.600', 'teal.300', 'Cell type: a text'],
  'type-boolean': ['violet.600', 'violet.300', 'Cell type: TRUE or FALSE'],
  'type-error': ['red.600', 'red.300', 'Cell type: an error'],
  'type-number-fill': [{ ref: 'blue.600', alpha: 0.12 }, { ref: 'blue.300', alpha: 0.16 }, ''],
  'type-date-fill': [{ ref: 'amber.600', alpha: 0.12 }, { ref: 'amber.300', alpha: 0.16 }, ''],
  'type-text-fill': [{ ref: 'teal.600', alpha: 0.12 }, { ref: 'teal.300', alpha: 0.16 }, ''],
  'type-boolean-fill': [{ ref: 'violet.600', alpha: 0.12 }, { ref: 'violet.300', alpha: 0.16 }, ''],
  'type-error-fill': [{ ref: 'red.600', alpha: 0.12 }, { ref: 'red.300', alpha: 0.16 }, ''],
  'syntax-key': ['blue.700', 'blue.300', 'JSON/YAML keys, Markdown link targets'],
  'syntax-string': ['green.700', 'green.300', 'Strings'],
  'syntax-number': ['amber.700', 'amber.300', 'Numbers'],
  'syntax-literal': ['violet.700', 'violet.300', 'true / false / null, function names'],
  'syntax-punct': ['ink.500', 'ink.150', 'Punctuation, comments, Markdown markers'],
};

/* ---------------------------------------------------------------------------
   Surfaces of the shell (D-63): [light, dark, description]. They name what a
   surface is for, so a component never picks a palette step itself.
   ------------------------------------------------------------------------- */
const NONE = [
  { ref: 'ink.900', alpha: 0 },
  { ref: 'paper.50', alpha: 0 },
];
export const shell = {
  'bg-shell': ['paper.25', 'ink.900', 'The bars round the sheet: menus, tabs, toolbar, formula bar, status'],
  'bg-shell-hover': ['paper.100', 'ink.700', 'Hover and open state of a control on a bar'],
  'bg-item-hover': ['paper.75', { ref: 'paper.50', alpha: 0.07 }, 'Hover and open state of an item in a menu or list'],
  'bg-fill': ['paper.75', { ref: 'paper.50', alpha: 0.07 }, 'A part with no outline: a choice, a track, a selected category, a literal'],
  'border-bar': [...NONE, 'Between two bars: none, they are one surface'],
  'border-shell': [
    { ref: 'ink.900', alpha: 0.09 },
    { ref: 'paper.50', alpha: 0.09 },
    'The one hairline: between the bars and the sheet, two rows, two sections',
  ],
  'border-float': [...NONE, 'Outline of a menu, a small window or a dialog: none, its shadow has the edge'],
};

/* ---------------------------------------------------------------------------
   Shared surfaces the app sets for itself: [light, dark]. The app's shell is
   one step quieter than the landing site's, which keeps the values in
   foundations.mjs and does not load these (app/css/app-surfaces.css).
   ------------------------------------------------------------------------- */
export const surfaces = {
  'bg-page': ['paper.25', 'ink.900'],
  'bg-surface': ['paper.0', 'ink.850'],
  'bg-raised': ['paper.0', 'ink.750'],
  'bg-hover': ['paper.100', 'ink.650'],
  'border-control': ['ink.300', 'ink.325'],
  overlay: [
    { ref: 'ink.900', alpha: 0.28 },
    { ref: 'ink.1000', alpha: 0.55 },
  ],
};

/* ---------------------------------------------------------------------------
   The colours a person can choose in Settings (D-116). Each keeps the lightness
   of every step of `paper` and `ink`, so what can be read on one can be read on
   all, and changes their hue: [chroma of the lightest paper, hue] and [chroma
   of the inks, hue]. Accents, marks and states are the same in all of them.
   `paper`, the default, is the two ramps as they are in foundations.mjs.
   ------------------------------------------------------------------------- */
export const palettes = {
  paper: null,
  gray: { paper: [0.002, 250], ink: [0.004, 256] },
  blue: { paper: [0.008, 250], ink: [0.032, 255] },
  green: { paper: [0.009, 150], ink: [0.019, 160] },
  rose: { paper: [0.008, 15], ink: [0.019, 10] },
};

/* ---------------------------------------------------------------------------
   Elevation in the app (D-63): the shadow a part takes, by what it is. Each is
   up to three layers [x, y, blur, spread, colour, alpha]: the edge, the
   contact shadow, the ambient shadow. The dark theme's edge is light: a dark
   one would not show. [light, dark, description].
   ------------------------------------------------------------------------- */
export const elevation = {
  'shadow-edge': [[[0, 0, 0, 1, 'ink.900', 0.1]], [[0, 0, 0, 1, 'paper.50', 0.13]], 'A field that lies on the shell: an edge, not lifted'],
  'shadow-raise': [
    [
      [0, 0, 0, 1, 'ink.900', 0.1],
      [0, 1, 2, 0, 'ink.900', 0.06],
    ],
    [
      [0, 0, 0, 1, 'paper.50', 0.13],
      [0, 1, 2, 0, '#000000', 0.2],
    ],
    'A part on the shell: the tab in front, a card, a button',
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
    'Menus, lists and small windows',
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
    'Dialogs',
  ],
};

// Cast on the sheet, so they follow the canvas: light in the hybrid theme.
export const canvasElevation = {
  'shadow-frozen-below': [[[0, 3, 6, -2, 'ink.900', 0.2]], [[0, 3, 6, -2, '#000000', 0.6]], 'Below the frozen rows'],
  'shadow-frozen-after': [[[2, 0, 6, 0, 'ink.900', 0.14]], [[2, 0, 6, 0, '#000000', 0.5]], 'After the frozen columns'],
};

/* ---------------------------------------------------------------------------
   States every part shares (D-80): [name, value, description]. A component
   takes them from here instead of choosing its own.
   ------------------------------------------------------------------------- */
export const states = [
  ['disabled-opacity', 0.5, 'Anything that cannot be used now'],
  ['press-tint', '12%', 'The tint of its own text colour a pressed control takes'],
];

/* ---------------------------------------------------------------------------
   Document colours — theme-independent. Colours a user puts into a document
   are data, offered in two palettes of 9 hues x 7 steps, plus white and black
   (D-13, D-71), beside the defaults for new conditional formats.

   standard: the steps share lightness and chroma, so any two hues of a step
   weigh the same on a sheet.
   vivid: each hue is as bright and as saturated as a screen can show it, so
   each has its own [lightness, chroma, hue] per step: 1-3 are bright fills,
   4 is the hue at its purest, 5-7 go deeper. Black text reads on steps 1-4;
   steps 6-7 read as text on white, and under white text (the build checks).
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
  vivid: {
    gray: [[0.977, 0, 0], [0.915, 0, 0], [0.83, 0, 0], [0.715, 0, 0], [0.56, 0, 0], [0.4, 0, 0], [0.24, 0, 0]],
    red: [[0.93, 0.045, 18], [0.85, 0.1, 18], [0.74, 0.16, 20], [0.635, 0.25, 27], [0.57, 0.23, 28], [0.47, 0.2, 28], [0.34, 0.14, 28]],
    orange: [[0.95, 0.045, 70], [0.89, 0.09, 70], [0.82, 0.14, 65], [0.745, 0.18, 55], [0.64, 0.17, 48], [0.5, 0.14, 45], [0.36, 0.1, 45]],
    yellow: [[0.985, 0.055, 107], [0.965, 0.12, 106], [0.94, 0.165, 103], [0.89, 0.18, 96], [0.79, 0.165, 82], [0.55, 0.12, 72], [0.39, 0.09, 65]],
    green: [[0.965, 0.055, 150], [0.92, 0.12, 150], [0.86, 0.19, 149], [0.77, 0.22, 147], [0.64, 0.2, 146], [0.49, 0.16, 146], [0.35, 0.11, 148]],
    teal: [[0.965, 0.045, 200], [0.925, 0.09, 198], [0.87, 0.13, 196], [0.785, 0.135, 200], [0.65, 0.12, 210], [0.5, 0.09, 215], [0.36, 0.065, 215]],
    blue: [[0.94, 0.035, 240], [0.87, 0.075, 238], [0.77, 0.135, 238], [0.66, 0.185, 248], [0.55, 0.21, 258], [0.45, 0.23, 263], [0.33, 0.19, 264]],
    violet: [[0.93, 0.045, 305], [0.85, 0.095, 305], [0.74, 0.17, 304], [0.62, 0.25, 302], [0.53, 0.29, 298], [0.43, 0.25, 295], [0.32, 0.18, 292]],
    pink: [[0.94, 0.045, 345], [0.87, 0.095, 345], [0.77, 0.17, 346], [0.67, 0.26, 350], [0.57, 0.23, 356], [0.46, 0.19, 0], [0.34, 0.14, 0]],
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
  'control-h-sm': [24, 32, 'A tool inside a row, a tab, a title or a message (never under --target-min)'],
  'check-size': [14, 18, 'Checkbox and radio button'],
  inset: [12, null, 'Block (top and bottom) padding of panels, dialogs, popovers'],
  'stack-gap': [12, null, 'Vertical gap between fields in a form (D-48)'],
  'section-gap': [16, null, 'Vertical gap between form sections; a rule sits in it (D-48)'],
};

// Inline padding, the same for every pointer: [name, px, description].
export const inline = [
  ['control-px', 8, 'Horizontal padding of controls and menu items'],
  ['inset-inline', 16, 'Side padding of panels, and of dialogs on a phone'],
  ['dialog-inline', 20, 'Side padding of dialogs'],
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

// Canvas and shell-surface pairs, checked in light, dark and hybrid.
export const contrastPairs = [
  ['fg-default', 'bg-shell', 4.5, 'Text on a bar'],
  ['fg-muted', 'bg-shell', 4.5, 'Secondary text on a bar'],
  ['fg-muted', 'bg-shell-hover', 4.5, 'Secondary text on a hovered bar control'],
  ['accent-text', 'bg-shell', 4.5, 'Accent text on a bar'],
  ['danger-text', 'bg-shell', 4.5, 'Error text on a bar'],
  ['warning-text', 'bg-shell-hover', 4.5, 'Warning text in a field on a bar'],
  ['warning-text', 'bg-raised', 4.5, 'Warning text in a field on a bar, while it is typed in'],
  ['fg-default', 'bg-fill over bg-raised', 4.5, 'A choice, a literal'],
  ['fg-muted', 'bg-fill over bg-raised', 4.5, 'The note under a choice'],
  ['fg-default', 'bg-item-hover over bg-raised', 4.5, 'An item under the pointer'],
  ['fg-muted', 'bg-item-hover over bg-raised', 4.5, 'The shortcut of an item under the pointer'],
  ['canvas-text', 'canvas-bg', 4.5, 'Cell text'],
  ['canvas-text', 'canvas-row-alt-light over canvas-bg', 4.5, 'Cell text on a light banded row'],
  ['canvas-text', 'canvas-row-alt', 4.5, 'Cell text on a banded row'],
  ['canvas-text', 'canvas-row-alt-strong', 4.5, 'Cell text on a dark banded row'],
  ['canvas-text', 'canvas-selection', 4.5, 'Cell text on a solid selection'],
  ['canvas-text', 'canvas-range-fill', 4.5, 'Cell text inside a selection'],
  ['canvas-text', 'canvas-find-match over canvas-bg', 4.5, 'Cell text in a find match'],
  ['canvas-text', 'state-modified', 4.5, 'Default text on an edited cell'],
  ['canvas-text-muted', 'canvas-bg', 4.5, 'Muted text in the canvas'],
  ['canvas-header-text', 'canvas-header-bg', 4.5, 'Row/column header label'],
  ['canvas-header-selected-text', 'canvas-header-selected-bg', 4.5, 'Selected header label'],
  ['canvas-text', 'canvas-heading-bg', 4.5, 'The name of a column'],
  ['canvas-header-text', 'canvas-heading-bg', 4.5, 'The mark of a column beside its name'],
  ['canvas-heading-rule', 'canvas-bg', 3, 'The line under the names of the columns'],
  ['canvas-error-text', 'canvas-bg', 4.5, 'Formula error value'],
  ['canvas-formula-text', 'canvas-bg', 4.5, 'Computed value'],
  ['canvas-formula-text', 'canvas-range-fill', 4.5, 'Computed value inside a selection'],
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
  ['type-number', 'canvas-bg', 3, 'Cell type: number'],
  ['canvas-text', 'type-number-fill over canvas-bg', 4.5, 'Cell text on the colour of its type: number'],
  ['type-date', 'canvas-bg', 3, 'Cell type: date'],
  ['canvas-text', 'type-date-fill over canvas-bg', 4.5, 'Cell text on the colour of its type: date'],
  ['type-text', 'canvas-bg', 3, 'Cell type: text'],
  ['canvas-text', 'type-text-fill over canvas-bg', 4.5, 'Cell text on the colour of its type: text'],
  ['type-boolean', 'canvas-bg', 3, 'Cell type: boolean'],
  ['canvas-text', 'type-boolean-fill over canvas-bg', 4.5, 'Cell text on the colour of its type: boolean'],
  ['type-error', 'canvas-bg', 3, 'Cell type: error'],
  ['canvas-text', 'type-error-fill over canvas-bg', 4.5, 'Cell text on the colour of its type: error'],
];
