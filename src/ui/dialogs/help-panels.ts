// SPDX-License-Identifier: MIT
/**
 * The Help menu's side panels: Getting Started, Formula and Function Help,
 * JSON That Opens as a Table, Terms and How It Works, Keyboard Shortcuts
 * (Formula Help and Shortcuts are searchable), and About. Each is something
 * read while working on the sheet, so each opens as a side panel beside the
 * grid rather than a dialog over it (design system D-46), only once at a
 * time, and closes with its × or Escape.
 */
import {
  Binary,
  BookOpen,
  BookText,
  Braces,
  BrushCleaning,
  CircleHelp,
  CircleX,
  FileSpreadsheet,
  FunctionSquare,
  GitCompare,
  History,
  Info,
  Keyboard,
  Lock,
  Save,
  Settings,
  TableProperties,
  type IconNode,
} from 'lucide';
import type { CommandId } from '../../app/commands';
import { isCommandAvailable } from '../../app/edition';
import { driveConfigured } from '../../app/drive/config';
import { fileSystemAccessAvailable } from '../../app/file-access';
import { t } from '../../app/i18n';
import { isAppWindow } from '../../app/app-window';
import { displayShortcut, displayShortcutKeys, isMacPlatform, SHORTCUT_GROUPS } from '../../app/shortcuts';
import { APP_VERSION_DISPLAY } from '../../app/version';
import { FUNCTION_INFOS, type FunctionCategory } from '../../core/formula';
import { parseJsonWorkbook } from '../../core/interchange/json-import';
import { columnLabel } from '../../core/formula/refs';
import { el } from '../dom';
import { functionDescription } from '../function-description';
import { createIcon } from '../icon';
import {
  keyCaps,
  tFormatted,
  tFormattedParagraph,
  tFormattedParagraphs,
  type FormattedParam,
} from '../formatted-text';
import { KIND_ICONS } from '../kind-icons';
import { VERSION_COMMAND, versionHint } from '../version-item';
import { formSection } from './form-layout';
import { externalLink, helpDetails } from './shared';
import { openSidePanel, sidePanelFillsScreen } from './side-panel';
import { linkButton, textButton } from '../components/button';
import { disclosure } from '../components/disclosure';
import { emptyState } from '../components/empty-state';
import { searchField } from '../components/search-field';

/** Canonical external links (also listed at the top of README.md). */
const SITE_URL = 'https://app.refrain-sheet.com/';
const RELEASES_URL = 'https://github.com/0x0da160/refrain-sheet/releases/';

/** Display order and heading for each function-help category. */
const FUNCTION_CATEGORY_ORDER: readonly FunctionCategory[] = [
  'math',
  'conditional',
  'logical',
  'information',
  'lookup',
  'text',
  'date',
  'statistics',
  'financial',
  'engineering',
  'database',
  'arrays',
  'compatibility',
];
const FUNCTION_CATEGORY_LABEL_KEY: Record<FunctionCategory, string> = {
  math: 'dialog.formulaHelp.category.math',
  conditional: 'dialog.formulaHelp.category.conditional',
  logical: 'dialog.formulaHelp.category.logical',
  information: 'dialog.formulaHelp.category.information',
  lookup: 'dialog.formulaHelp.category.lookup',
  text: 'dialog.formulaHelp.category.text',
  date: 'dialog.formulaHelp.category.date',
  statistics: 'dialog.formulaHelp.category.statistics',
  financial: 'dialog.formulaHelp.category.financial',
  engineering: 'dialog.formulaHelp.category.engineering',
  database: 'dialog.formulaHelp.category.database',
  arrays: 'dialog.formulaHelp.category.arrays',
  compatibility: 'dialog.formulaHelp.category.compatibility',
};

/** Runs a command, as a menu does. */
type RunCommand = (id: CommandId) => void;

/** Help ▸ About: what the app is, its version, and where it lives. */
export function showAboutPanel(run: RunCommand): Promise<void> {
  return openSidePanel<void>(
    { title: t('dialog.about.title'), icon: Info, fallback: undefined, key: 'help.about' },
    (body) => {
      body.classList.add('about-panel');
      const version = t('dialog.about.version', { version: APP_VERSION_DISPLAY });
      body.append(
        formSection(null, [
          isCommandAvailable(VERSION_COMMAND)
            ? linkButton({
                label: version,
                className: 'about-version',
                attrs: { 'data-tooltip': versionHint() },
                onClick: () => run(VERSION_COMMAND),
              })
            : el('p', { className: 'about-version', text: version }),
          el('p', { text: t('dialog.about.tagline') }),
          el('p', { text: driveConfigured() ? t('dialog.about.bodyHosted') : t('dialog.about.body') }),
        ]),
        formSection(t('dialog.about.links'), [
          el('ul', { className: 'help-links about-links' }, [
            el('li', {}, [externalLink(t('dialog.about.webApp'), SITE_URL)]),
            el('li', {}, [externalLink(t('dialog.about.releases'), RELEASES_URL)]),
          ]),
        ]),
        el('p', { className: 'dialog-note', text: 'MIT License — Copyright (c) 2026 0x0da160' }),
      );
    },
  );
}

/**
 * A help topic's heading: its icon on a small tinted tile, then its title
 * (D-61). The icon is the one the topic's command has elsewhere (D-58).
 */
function helpTopicTitle(icon: IconNode, title: string): HTMLElement {
  return el('h3', { className: 'form-section-title help-topic-title' }, [
    el('span', { className: 'help-topic-icon', attrs: { 'aria-hidden': 'true' } }, [
      createIcon(icon, '', 16),
    ]),
    el('span', { text: title }),
  ]);
}

/**
 * What Getting Started offers to do, in order: its texts
 * (`dialog.gettingStarted.<goal>`), and the buttons that begin it. A goal
 * begins with no file open, so each of its commands works without one.
 */
const GOALS: ReadonlyArray<{
  id: string;
  icon: IconNode;
  starts: ReadonlyArray<readonly [command: CommandId, labelKey: string]>;
}> = [
  {
    id: 'csv',
    icon: KIND_ICONS.csv,
    starts: [
      ['file.open', 'welcome.open'],
      ['help.sampleRegulars', 'welcome.trySample'],
    ],
  },
  {
    id: 'calc',
    icon: KIND_ICONS.grid,
    starts: [
      ['file.new', 'welcome.new'],
      ['help.sampleSales', 'welcome.trySample'],
    ],
  },
  { id: 'compare', icon: GitCompare, starts: [['data.compareDiff', 'menu.data.compareDiff']] },
  { id: 'clean', icon: BrushCleaning, starts: [['file.open', 'welcome.open']] },
  {
    id: 'write',
    icon: KIND_ICONS.markdown,
    starts: [
      ['file.newMarkdown', 'dialog.gettingStarted.newDocument'],
      ['help.sampleNotes', 'welcome.trySample'],
    ],
  },
];

/** The other help texts, at the end of Getting Started. */
const MORE_HELP = [
  ['help.formula', 'menu.help.formula'],
  ['help.terms', 'menu.help.terms'],
  ['help.shortcuts', 'menu.help.shortcuts'],
] as const;

/**
 * Help ▸ Getting Started: not a manual of the buttons, which name
 * themselves, but what a person comes to do (D-92). Each goal says the one
 * thing worth knowing before it and has the button that begins it; then the
 * places people get stuck, by what they see there; then the other help.
 */
export async function showGettingStartedPanel(run: RunCommand): Promise<void> {
  await openSidePanel<'started' | null>(
    {
      title: t('dialog.gettingStarted.title'),
      icon: BookOpen,
      fallback: null,
      key: 'help.gettingStarted',
    },
    (body, _buttons, closeWith) => {
      body.classList.add('getting-started');
      const text = (id: string, params?: Record<string, FormattedParam>): HTMLElement =>
        tFormattedParagraph(`dialog.gettingStarted.${id}`, params);
      // Beside the sheet it stays, for what comes next. Where it would hide what a button opens, it goes.
      const start = (command: CommandId): void => {
        if (sidePanelFillsScreen()) {
          closeWith('started');
        }
        run(command);
      };
      const goal = ({ id, icon, starts }: (typeof GOALS)[number]): HTMLElement =>
        el('section', { className: 'getting-started-goal' }, [
          helpTopicTitle(icon, t(`dialog.gettingStarted.${id}.title`)),
          text(`${id}.body`),
          el(
            'div',
            { className: 'getting-started-buttons' },
            starts.map(([command, labelKey]) =>
              textButton({ label: t(labelKey), small: true, onClick: () => start(command) }),
            ),
          ),
        ]);
      const trouble = (id: string, params?: Record<string, FormattedParam>): HTMLElement =>
        disclosure(t(`dialog.gettingStarted.${id}.title`), { children: [text(`${id}.body`, params)] })
          .element;
      body.append(
        text(driveConfigured() ? 'introHosted' : 'intro'),
        el('div', { className: 'form-section' }, GOALS.map(goal)),
        formSection(t('dialog.gettingStarted.trouble'), [
          trouble('protected'),
          trouble('garbled'),
          // Where the browser writes to the file itself, saving changes it.
          ...(fileSystemAccessAvailable() ? [] : [trouble('download')]),
          trouble('unsort'),
          trouble('find', { search: keyCaps(displayShortcut('Alt+/', isMacPlatform())) }),
        ]),
        formSection(t('dialog.gettingStarted.more'), [
          el(
            'ul',
            { className: 'help-links' },
            MORE_HELP.map(([command, labelKey]) =>
              el('li', {}, [linkButton({ label: t(labelKey), onClick: () => run(command) })]),
            ),
          ),
        ]),
      );
    },
  );
}

/** A help text's paragraphs, one per line of the catalog value: the point first, then the details. */
const paragraphs = tFormattedParagraphs;

/**
 * The topics of Terms and How It Works, in order: each a heading and its
 * paragraphs (`dialog.terms.<topic>`), led by the icon of the commands the
 * topic is about (D-58).
 */
const TERMS_TOPICS: ReadonlyArray<readonly [string, IconNode]> = [
  ['files', FileSpreadsheet],
  ['encoding', Binary],
  ['saved', Save],
  ['settings', Settings],
  ['protect', Lock],
  ['versions', History],
];

/**
 * Help ▸ Terms and How It Works: the background that dialogs and messages
 * would otherwise repeat, so they can stay short. How a CSV file is saved
 * and what RSF adds, encodings with the BOM and line endings, what a file
 * keeps, where settings apply, file protection and sheet locks, and
 * versions. Each topic leads with its point.
 */
export function showTermsPanel(): Promise<void> {
  return openSidePanel<void>(
    { title: t('dialog.terms.title'), icon: BookText, fallback: undefined, key: 'help.terms' },
    (body) => {
      body.classList.add('terms-help');
      body.append(
        ...TERMS_TOPICS.map(([topic, icon]) =>
          el('section', { className: 'form-section help-topic' }, [
            helpTopicTitle(icon, t(`dialog.terms.${topic}.title`)),
            ...paragraphs(`dialog.terms.${topic}.body`),
          ]),
        ),
      );
    },
  );
}

/** JSON the import refuses, in order: a sample and how to change it (`dialog.jsonTable.refused.<id>`). */
const REFUSED_JSON = ['wrapped', 'nested', 'noKeys', 'lines'] as const;

/** A sample of several lines, set as text. */
const codeBlock = (text: string): HTMLElement =>
  el('pre', { className: 'fmt-code-block' }, [el('code', { text })]);

/**
 * The table File > Import > Import JSON as Table… makes of `json`, under the sheet's
 * own row and column headings. It is read by the import itself, so the help
 * cannot show anything the import does not do.
 */
function importedTable(json: string): HTMLElement {
  const read = parseJsonWorkbook(new TextEncoder().encode(json));
  const rows = read.ok ? read.rows : [];
  const columns = Array.from({ length: read.ok ? read.columnCount : 0 }, (_, col) => columnLabel(col));
  return el(
    'table',
    { className: 'data-table', attrs: { 'aria-label': t('dialog.jsonTable.shape.table') } },
    [
      el('thead', {}, [
        el('tr', {}, [el('td'), ...columns.map((name) => el('th', { text: name, attrs: { scope: 'col' } }))]),
      ]),
      el(
        'tbody',
        {},
        rows.map((row, i) =>
          el('tr', {}, [
            el('th', { text: String(i + 1), attrs: { scope: 'row' } }),
            ...row.map((value) => el('td', { text: value })),
          ]),
        ),
      ),
    ],
  );
}

/**
 * Help ▸ JSON That Opens as a Table: the one shape Data > Import JSON as
 * Table… reads, with a sample and the table it becomes; how keys and values
 * become columns and cells; the shapes it refuses and how to change them;
 * and what the opened table is. The "?" beside the import on the home screen
 * and the message about a file it refused open it too.
 */
export function showJsonTableHelpPanel(): Promise<void> {
  return openSidePanel<void>(
    { title: t('dialog.jsonTable.title'), icon: CircleHelp, fallback: undefined, key: 'help.jsonTable' },
    (body) => {
      body.classList.add('json-table-help');
      const topic = (id: string, icon: IconNode, blocks: HTMLElement[]): HTMLElement =>
        el('section', { className: 'form-section help-topic' }, [
          helpTopicTitle(icon, t(`dialog.jsonTable.${id}.title`)),
          ...blocks,
        ]);
      const sample = t('dialog.jsonTable.shape.sample');
      body.append(
        el('div', { className: 'form-section' }, paragraphs('dialog.jsonTable.intro')),
        topic('shape', Braces, [
          codeBlock(sample),
          tFormattedParagraph('dialog.jsonTable.shape.result'),
          importedTable(sample),
        ]),
        topic('rules', TableProperties, [
          el(
            'ul',
            { className: 'help-list' },
            paragraphs('dialog.jsonTable.rules.body').map((rule) => el('li', {}, [rule])),
          ),
        ]),
        topic(
          'refused',
          CircleX,
          REFUSED_JSON.map((id) =>
            el('div', { className: 'help-refused' }, [
              codeBlock(t(`dialog.jsonTable.refused.${id}.sample`)),
              tFormattedParagraph(`dialog.jsonTable.refused.${id}.fix`),
            ]),
          ),
        ),
        topic('after', FileSpreadsheet, paragraphs('dialog.jsonTable.after.body')),
        helpDetails(tFormatted('dialog.jsonTable.note.encoding'), tFormatted('dialog.jsonTable.note.digits')),
      );
    },
  );
}

/**
 * Help ▸ Keyboard Shortcuts: every shortcut, grouped by task, named for this
 * platform. The search field at the top keeps the rows whose keys or
 * description hold what is typed (and the groups that still have one).
 */
export function showShortcutsPanel(): Promise<void> {
  return openSidePanel<void>(
    { title: t('dialog.shortcuts.title'), icon: Keyboard, fallback: undefined, key: 'help.shortcuts' },
    (body) => {
      const { element: searchBox, input: search } = searchField({
        label: t('dialog.shortcuts.search'),
        attrs: { 'data-autofocus': 'true' },
      });
      body.append(
        searchBox,
        helpDetails(tFormatted('dialog.shortcuts.note'), tFormatted('dialog.shortcuts.appearanceNote')),
      );
      const mac = isMacPlatform();
      const groups: FunctionGroup[] = [];
      for (const group of SHORTCUT_GROUPS) {
        const table = el('table', { className: 'data-table shortcut-table' });
        const rows: HelpEntry[] = [];
        for (const { keys, appWindowKeys = [], descKey } of group.items) {
          const shown = displayShortcutKeys(isAppWindow() ? [...appWindowKeys, ...keys] : keys, mac);
          // One key cap per alternative ("Ctrl+Y / Ctrl+Shift+Z"); no key combination holds a space.
          const caps = shown.split(' / ').flatMap((combo, i) => [...(i > 0 ? [' / '] : []), keyCaps(combo)]);
          const row = el('tr', {}, [el('td', {}, caps), el('td', { text: t(descKey) })]);
          table.append(row);
          rows.push({ el: row, text: `${shown} ${t(descKey)}`.toLowerCase() });
        }
        const section = formSection(t(group.titleKey), [table]);
        groups.push({ el: section, rows });
        body.append(section);
      }
      const noResults = emptyState(t('dialog.shortcuts.noResults'));
      noResults.hidden = true;
      body.append(noResults);
      search.addEventListener('input', () => {
        const q = search.value.trim().toLowerCase();
        let any = false;
        for (const group of groups) {
          let anyInGroup = false;
          for (const { el: row, text } of group.rows) {
            row.hidden = q !== '' && !text.includes(q);
            anyInGroup = anyInGroup || !row.hidden;
          }
          group.el.hidden = !anyInGroup;
          any = any || anyInGroup;
        }
        noResults.hidden = any;
      });
    },
  );
}

/**
 * Help ▸ Formula and Function Help: an offline, searchable reference.
 * Function entries are built from `FUNCTION_INFOS` (the same source
 * autocomplete and the evaluator use), so the help can never list a
 * function that is not implemented. The search box filters both the topic
 * sections and the function entries.
 */
export function showFormulaHelpPanel(): Promise<void> {
  return openSidePanel<void>(
    { title: t('dialog.formulaHelp.title'), icon: FunctionSquare, fallback: undefined, key: 'help.formula' },
    (body) => {
      body.classList.add('formula-help');
      const { element: searchBox, input: search } = searchField({
        label: t('dialog.formulaHelp.search'),
        attrs: { 'data-autofocus': 'true' },
      });
      body.append(tFormattedParagraph('dialog.formulaHelp.intro'), searchBox);

      const entries: HelpEntry[] = [];
      const section = (headingKey: string, ...blocks: HTMLElement[]): HTMLElement => {
        const sec = formSection(t(headingKey), blocks);
        sec.classList.add('help-section');
        entries.push({ el: sec, text: sec.textContent?.toLowerCase() ?? '' });
        return sec;
      };
      const { funcSection, categoryGroups } = functionList();
      const topics = topicSections(section);
      body.append(...topics.slice(0, 5), funcSection, ...topics.slice(5));

      const noResults = emptyState(t('dialog.formulaHelp.noResults'));
      noResults.hidden = true;
      body.append(noResults);
      search.addEventListener('input', () =>
        filterHelp(search.value.trim().toLowerCase(), entries, categoryGroups, funcSection, noResults),
      );
    },
  );
}

interface HelpEntry {
  el: HTMLElement;
  text: string;
}

interface FunctionGroup {
  el: HTMLElement;
  rows: HelpEntry[];
}

type SectionBuilder = (headingKey: string, ...blocks: HTMLElement[]) => HTMLElement;

const helpCode = (text: string): HTMLElement => el('code', { className: 'fmt-code', text });

/** Code samples on one line, separated by spaces. */
function helpCodeList(samples: string[]): HTMLElement {
  return el(
    'p',
    { className: 'help-examples' },
    samples.flatMap((s, i) => (i === 0 ? [helpCode(s)] : [document.createTextNode(' '), helpCode(s)])),
  );
}

/**
 * Every topic section, in order: the five on formula syntax and how formula
 * cells look (shown before the functions), then errors and the feature-area
 * topics (after them).
 */
function topicSections(section: SectionBuilder): HTMLElement[] {
  const p = paragraphs;
  const s = 'dialog.formulaHelp.section.';
  return [
    section(`${s}syntax`, ...p('dialog.formulaHelp.syntaxBody')),
    section(`${s}marks`, ...p('dialog.formulaHelp.marksBody')),
    section(
      `${s}references`,
      ...p('dialog.formulaHelp.referencesBody'),
      helpCodeList(['A1', 'B2', 'AA10', '$A$1', '$A1', 'A$1']),
    ),
    section(
      `${s}ranges`,
      ...p('dialog.formulaHelp.rangesBody'),
      helpCodeList(['A1:B10', 'A:A', 'A:C', '1:1', '2:10']),
    ),
    section(
      `${s}operators`,
      ...p('dialog.formulaHelp.operatorsBody'),
      helpCodeList(['+', '-', '*', '/', '&', '( )', '=', '<>', '<', '>', '<=', '>=']),
    ),
    section(`${s}errors`, ...p('dialog.formulaHelp.errorsIntro'), helpErrorList()),
    section(
      `${s}criteria`,
      ...p('dialog.formulaHelp.criteriaBody'),
      helpCodeList(['"apple"', '"<>apple"', '">10"', '"<=5"', '"*text*"', '"?"', '"~*"']),
    ),
    section(
      `${s}lookups`,
      ...p('dialog.formulaHelp.lookupsBody'),
      helpCodeList(['=XLOOKUP(A1,B:B,C:C,"none")', '=VLOOKUP(A1,B1:D9,3,FALSE)', '=MATCH(A1,B1:B9,0)']),
    ),
    section(
      `${s}entering`,
      ...p('dialog.formulaHelp.enteringBody'),
      helpCodeList(['1,234', '12%', '¥1,000', '12/24', "'00123"]),
    ),
    section(
      `${s}dates`,
      ...p('dialog.formulaHelp.datesBody'),
      helpCodeList(['=DATE(2026,7,25)', '=YEAR(A1)', '=DATEDIF(A1,B1,"Y")', '=TODAY()', '=NOW()']),
    ),
    section(
      `${s}text`,
      ...p('dialog.formulaHelp.textBody'),
      helpCodeList(['=LEN(A1)', '=MID(A1,2,3)', '=TEXTJOIN(", ",TRUE,A1:A9)', '=SUBSTITUTE(A1,"-","/")']),
    ),
    section(
      `${s}names`,
      ...p('dialog.formulaHelp.namesBody'),
      helpCodeList(['=LET(x,A1*2,x+1)', '=LAMBDA(x,x*1.1)(A1)', '=MAP(A1:A9,LAMBDA(x,x*2))']),
    ),
    section(
      `${s}arrays`,
      ...p('dialog.formulaHelp.arraysBody'),
      helpCodeList(['=SORT(A1:C9,2,-1)', '=UNIQUE(A1:A9)', '=FILTER(A1:C9,B1:B9>5)', '=SEQUENCE(5,2)']),
    ),
    section(`${s}filterVsFilter`, ...p('dialog.formulaHelp.filterVsFilterBody')),
    section(`${s}autocomplete`, ...p('dialog.formulaHelp.autocompleteBody')),
  ];
}

/**
 * The functions (from the shared source of truth), grouped by category so
 * the list reads as a reference rather than one long alphabetical wall;
 * FUNCTION_INFOS is already name-sorted, so each category stays
 * alphabetical too. Each function is one entry (signature, description,
 * example stacked) so it reads in a narrow panel; entries carry their
 * searchable text.
 */
function functionList(): { funcSection: HTMLElement; categoryGroups: FunctionGroup[] } {
  const funcSection = formSection(t('dialog.formulaHelp.section.functions'), []);
  funcSection.classList.add('help-section');
  const categoryGroups: FunctionGroup[] = [];
  for (const category of FUNCTION_CATEGORY_ORDER) {
    const infos = FUNCTION_INFOS.filter((info) => info.category === category);
    if (infos.length === 0) {
      continue;
    }
    const list = el('dl', { className: 'help-fn-list' });
    const rows: HelpEntry[] = [];
    for (const info of infos) {
      const desc = functionDescription(info);
      const row = el('div', { className: 'help-fn' }, [
        el('dt', {}, [helpCode(info.signature)]),
        el('dd', { text: desc }),
        el('dd', { className: 'help-fn-example' }, [helpCode(info.example)]),
      ]);
      list.append(row);
      rows.push({ el: row, text: `${info.name} ${info.signature} ${desc} ${info.example}`.toLowerCase() });
    }
    const group = el('div', { className: 'help-fn-group' }, [
      el('h4', { className: 'form-subtitle', text: t(FUNCTION_CATEGORY_LABEL_KEY[category]) }),
      list,
    ]);
    categoryGroups.push({ el: group, rows });
    funcSection.append(group);
  }
  return { funcSection, categoryGroups };
}

/** Every formula error value with its explanation. */
function helpErrorList(): HTMLElement {
  const errorList = el('ul', { className: 'help-errors' });
  const errors: Array<[string, string]> = [
    ['#ERROR!', 'dialog.formulaHelp.err.error'],
    ['#NAME?', 'dialog.formulaHelp.err.name'],
    ['#VALUE!', 'dialog.formulaHelp.err.value'],
    ['#DIV/0!', 'dialog.formulaHelp.err.div0'],
    ['#REF!', 'dialog.formulaHelp.err.ref'],
    ['#CYCLE!', 'dialog.formulaHelp.err.cycle'],
    ['#N/A', 'dialog.formulaHelp.err.na'],
    ['#NUM!', 'dialog.formulaHelp.err.num'],
    ['#NULL!', 'dialog.formulaHelp.err.null'],
    ['#SPILL!', 'dialog.formulaHelp.err.spill'],
    ['#CALC!', 'dialog.formulaHelp.err.calc'],
  ];
  for (const [errCode, descKey] of errors) {
    errorList.append(el('li', {}, [helpCode(errCode), document.createTextNode(` — ${t(descKey)}`)]));
  }
  return errorList;
}

/** Show only the help sections and function entries matching `q` (all when empty). */
function filterHelp(
  q: string,
  entries: HelpEntry[],
  categoryGroups: FunctionGroup[],
  funcSection: HTMLElement,
  noResults: HTMLElement,
): void {
  let anyVisible = false;
  for (const entry of entries) {
    const show = q === '' || entry.text.includes(q);
    entry.el.hidden = !show;
    anyVisible = anyVisible || show;
  }
  let anyRow = false;
  for (const group of categoryGroups) {
    let anyInGroup = false;
    for (const { el: row, text } of group.rows) {
      const show = q === '' || text.includes(q);
      row.hidden = !show;
      anyInGroup = anyInGroup || show;
    }
    group.el.hidden = !anyInGroup;
    anyRow = anyRow || anyInGroup;
  }
  funcSection.hidden = !anyRow;
  noResults.hidden = anyVisible || anyRow;
}
