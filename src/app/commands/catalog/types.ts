// SPDX-License-Identifier: MIT
/**
 * The shape of one entry in the command catalog: everything the application
 * knows about a command id in one place — when it applies, why it does not,
 * and what it does. `Commands.isEnabled` / `disabledReason` / `run` look the
 * id up here instead of switching over it three times.
 *
 * Presentation (menu placement, icon, shortcut label) stays in the UI layer,
 * which the app layer never imports; `tests/app/commands/catalog.test.ts`
 * checks that every catalog id is reachable from the UI and localized.
 */
import { isWorkbook } from '../../../core/editor-document';
import type { AppState, Tab } from '../../state';
import type { TextLinesPort } from '../../ports/source-port';
import type { UiPort } from '../../ports/ui-port';
import type { CleanUpCommands } from '../clean-up';
import type { ConditionalFormatCommands } from '../conditional-format';
import type { CommentCommands } from '../comment';
import type { CompareCommands } from '../compare';
import type { ValidationCommands } from '../data-validation';
import type { SparklineCommands } from '../sparklines';
import type { DriveIoCommands } from '../drive-io';
import type { FileIoCommands } from '../file-io';
import type { FilterCommands } from '../filter';
import type { FormatCommands } from '../format';
import type { Commands } from '../index';
import type { LinkCommands } from '../links';
import type { NameCommands } from '../names';
import type { ObjectCommands } from '../objects';
import type { PasteFillCommands } from '../paste-fill';
import type { PivotCommands } from '../pivot';
import type { RangeOpsCommands } from '../range-ops';
import type { RemoveDuplicatesCommands } from '../remove-duplicates';
import type { SortCommands } from '../sort';
import type { SqlCommands } from '../sql';
import type { SheetFolderCommands } from '../sheet-folders';
import type { TableCommands } from '../tables';
import type { WorksheetCommands } from '../worksheets';

/** The feature controllers `Commands` composes, handed to catalog handlers. */
export interface CommandParts {
  readonly fileIo: FileIoCommands;
  /** Null in the offline build, which compiles Google Drive out. */
  readonly drive: DriveIoCommands | null;
  readonly filter: FilterCommands;
  readonly sort: SortCommands;
  readonly validation: ValidationCommands;
  readonly sparklines: SparklineCommands;
  readonly names: NameCommands;
  readonly conditionalFormat: ConditionalFormatCommands;
  readonly comment: CommentCommands;
  readonly links: LinkCommands;
  readonly tables: TableCommands;
  readonly objects: ObjectCommands;
  readonly worksheets: WorksheetCommands;
  readonly folders: SheetFolderCommands;
  readonly pasteFill: PasteFillCommands;
  readonly rangeOps: RangeOpsCommands;
  readonly cleanUp: CleanUpCommands;
  readonly removeDuplicates: RemoveDuplicatesCommands;
  readonly format: FormatCommands;
  readonly sql: SqlCommands;
  readonly compare: CompareCommands;
  readonly pivot: PivotCommands;
}

/** What a catalog entry sees when it is queried or run. */
export interface CommandContext {
  readonly commands: Commands;
  readonly parts: CommandParts;
  readonly state: AppState;
  readonly ui: UiPort;
  readonly dom: Document;
  /** The active tab at the moment of the query or run, or null. */
  readonly tab: Tab | null;
}

export interface CommandSpec {
  /** When the command currently makes sense (menu enabled state). Omitted: always. */
  enabled?(ctx: CommandContext): boolean;
  /**
   * Why a disabled command is disabled, when that is not self-evident from
   * context (no selection, no open tab). Consulted only while disabled.
   */
  disabledReason?(ctx: CommandContext): string | null;
  /**
   * Running it again right after makes a second document, shape, file dialog
   * or download, which nobody asks for within half a second: it is the same
   * press again, from a double click, a slow screen or a key held down, and
   * does nothing. A function decides with what is true at the second press.
   * Left out for what is meant to be repeated (Undo, zoom, inserting rows).
   */
  once?: boolean | ((ctx: CommandContext) => boolean);
  /**
   * It reads the file, to write or check it, so what is being typed is
   * entered first. A toolbar button and a key leave the cell's editor open.
   */
  takesTyping?: boolean;
  run(ctx: CommandContext): unknown;
}

/** `spec`, run once for one press (see `CommandSpec.once`). */
export function oncePerPress(spec: CommandSpec): CommandSpec {
  return { ...spec, once: true };
}

/** `spec`, with what is being typed entered first (see `CommandSpec.takesTyping`). */
export function takingTyping(spec: CommandSpec): CommandSpec {
  return { ...spec, takesTyping: true };
}

/** A command that needs an open tab: run is a no-op without one. */
export function withTab(
  run: (ctx: CommandContext, tab: Tab) => unknown,
  enabled?: (ctx: CommandContext, tab: Tab) => boolean,
): CommandSpec {
  return {
    enabled: (ctx) => ctx.tab !== null && (enabled?.(ctx, ctx.tab) ?? true),
    run: (ctx) => (ctx.tab ? run(ctx, ctx.tab) : undefined),
  };
}

/** True when a tab is open. */
export function hasTab(ctx: CommandContext): boolean {
  return ctx.tab !== null;
}

/** True when the active tab has a selection. */
export function hasSelection(ctx: CommandContext): boolean {
  return ctx.tab?.selection != null;
}

/**
 * What the active tab shows, which decides the commands that apply to it:
 * `csv` a CSV file, `grid` an RSF sheet of cells, `paper` a grid-paper sheet
 * (its squares take no values or formatting), `text` a Markdown, JSON, YAML
 * or text sheet (one text editor, no cells), `none` no open tab.
 */
export type Scene = 'none' | 'csv' | 'grid' | 'paper' | 'text';

export function sceneOf(tab: Tab | null): Scene {
  if (!tab) {
    return 'none';
  }
  if (!isWorkbook(tab.doc)) {
    return 'csv';
  }
  const sheet = tab.doc.activeSheet;
  if (sheet.kind !== 'grid') {
    return 'text';
  }
  return sheet.paper === undefined ? 'grid' : 'paper';
}

/** The lines of the text sheet in front, or null when there is none, or a Markdown one that shows no lines. */
export function linesOf(ctx: CommandContext): TextLinesPort | null {
  return sceneOf(ctx.tab) === 'text' ? (ctx.commands.textLines?.() ?? null) : null;
}

/** A selection among cells that hold values: on a CSV or an RSF sheet of cells. */
export function hasCellSelection(ctx: CommandContext): boolean {
  const scene = sceneOf(ctx.tab);
  return hasSelection(ctx) && (scene === 'csv' || scene === 'grid');
}

/** A selection on a sheet with rows and columns: any but a Markdown, JSON, YAML or text sheet. */
export function hasGridSelection(ctx: CommandContext): boolean {
  const scene = sceneOf(ctx.tab);
  return hasSelection(ctx) && (scene === 'csv' || scene === 'grid' || scene === 'paper');
}
