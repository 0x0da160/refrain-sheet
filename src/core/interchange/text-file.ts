// SPDX-License-Identifier: MIT
/**
 * Plain-text files that open straight into an editor worksheet (Markdown,
 * JSON, YAML, text) and save back to the same file. The file's text becomes
 * the worksheet's single cell with `\n` line breaks, and its bytes are kept,
 * so that a save copies every line that was not edited (`text-save.ts`).
 */
import type { WorksheetKind } from '../workbook/worksheet';
import { isWorkbook, type EditorDocument } from '../editor-document';
import {
  decodeBytes,
  decodesCleanly,
  detectEncoding,
  encodeText,
  findUnrepresentableChars,
  isUtf16,
  replaceUnrepresentableChars,
  startsWithBom,
  UTF8_BOM,
  type EncodingId,
} from '../csv/encoding';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../csv/serializer';
import { CODE_EXTENSIONS } from '../source/code-language';
import { textParts, withLineEndings, type TextPart } from './text-save';

/** The worksheet kinds a plain-text file can open as. */
export type TextFileKind = Exclude<WorksheetKind, 'grid'>;

export type LineEnding = 'lf' | 'crlf' | 'cr';

/** The file as of the last open or save: how its bytes are laid out, and what they say. */
export interface TextFileFormat {
  kind: TextFileKind;
  encoding: EncodingId;
  bom: boolean;
  /** The line ending most lines have, or the one to give new lines while the file has a single line. */
  lineEnding: LineEnding;
  /** Whether other lines end in another way. */
  mixedLineEndings: boolean;
  /** Whether some bytes are no character in this encoding; the text shows them as U+FFFD. */
  undecodable: boolean;
  /** The file's text, with `\n` line breaks. */
  savedText: string;
  savedBytes: Uint8Array;
}

const EXTENSION_KINDS: ReadonlyArray<readonly [string, TextFileKind]> = [
  ['.md', 'markdown'],
  ['.markdown', 'markdown'],
  ['.json', 'json'],
  ['.yaml', 'yaml'],
  ['.yml', 'yaml'],
  ['.txt', 'text'],
  ...CODE_EXTENSIONS.map((extension) => [extension, 'text'] as const),
];

/** The editor a file with this name opens in, or null when it is not a plain-text file. */
export function textFileKindOf(name: string): TextFileKind | null {
  const lower = name.toLowerCase();
  for (const [ext, kind] of EXTENSION_KINDS) {
    if (lower.endsWith(ext)) {
      return kind;
    }
  }
  return null;
}

/** The file name without its plain-text extension. */
export function textFileBaseName(name: string): string {
  const lower = name.toLowerCase();
  for (const [ext] of EXTENSION_KINDS) {
    if (lower.endsWith(ext)) {
      return name.slice(0, -ext.length);
    }
  }
  return name;
}

/** What the byte-order mark is as a character. */
const BOM = '\ufeff';

const LINE_BREAKS: Record<LineEnding, string> = { lf: '\n', crlf: '\r\n', cr: '\r' };

function forEachLineEnding(text: string, see: (ending: LineEnding) => void): void {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 10) {
      see('lf');
    } else if (ch === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        see('crlf');
        i++;
      } else {
        see('cr');
      }
    }
  }
}

/** What `bytes` are as a text file in `encoding`. A file with a single line has no line ending to tell, so it is `unseen`. */
export function textFileFormat(
  kind: TextFileKind,
  encoding: EncodingId,
  bytes: Uint8Array,
  unseen: LineEnding = 'lf',
): TextFileFormat {
  // Decoding leaves out the BOM.
  const raw = decodeBytes(bytes, encoding);
  const counts = { lf: 0, crlf: 0, cr: 0 };
  forEachLineEnding(raw, (ending) => counts[ending]++);
  const { lf, crlf, cr } = counts;
  const most = crlf > lf && crlf >= cr ? 'crlf' : cr > lf && cr > crlf ? 'cr' : 'lf';
  return {
    kind,
    encoding,
    bom: startsWithBom(bytes, encoding),
    lineEnding: lf + crlf + cr > 0 ? most : unseen,
    mixedLineEndings: Math.max(lf, crlf, cr) < lf + crlf + cr,
    undecodable: !decodesCleanly(bytes, encoding),
    savedText: raw.replace(/\r\n?/g, '\n'),
    savedBytes: bytes,
  };
}

/** Reads a text file. The encoding is detected the same way a CSV's is. */
export function decodeTextFile(
  bytes: Uint8Array,
  kind: TextFileKind,
): { text: string; format: TextFileFormat; detection: ReturnType<typeof detectEncoding> } {
  const detection = detectEncoding(bytes);
  const format = textFileFormat(kind, detection.encoding, bytes);
  return { text: format.savedText, detection, format };
}

/** A text ready to be written into its file. */
export interface TextFileSave {
  /** The encoding the file is written in. */
  encoding: EncodingId;
  /** Characters of the edited text that this encoding cannot hold. */
  unrepresentable: string[];
  /** The bytes to write; those characters become numeric character references. */
  encode(): Uint8Array;
  /** What the file is once `bytes`, which `encode` gave, are written. */
  written(bytes: Uint8Array): TextFileFormat;
}

/**
 * Prepares `text` (with `\n` line breaks) for the file in `format`. Every line
 * that was not edited keeps its bytes, and with another line ending or BOM in
 * `options` still does, those apart. Another encoding writes the whole file
 * anew; bytes that are no character are then written as U+FFFD.
 */
export function saveTextFile(
  text: string,
  format: TextFileFormat,
  options: SaveOptions = KEEP_SAVE_OPTIONS,
): TextFileSave {
  const encoding = options.encoding === 'keep' ? format.encoding : options.encoding;
  const lineEnding = options.lineEnding === 'keep' ? format.lineEnding : options.lineEnding;
  return {
    encoding,
    ...(encoding === format.encoding
      ? patched(text, format, options)
      : reencoded(text, format, encoding, options)),
    written: (bytes) => textFileFormat(format.kind, encoding, bytes, lineEnding),
  };
}

type Encoded = Pick<TextFileSave, 'unrepresentable' | 'encode'>;

/** The whole text in another encoding. */
function reencoded(
  text: string,
  format: TextFileFormat,
  encoding: EncodingId,
  options: SaveOptions,
): Encoded {
  const hasBom = options.bom === 'keep' ? format.bom : options.bom === 'add';
  // UTF-16 is told by its BOM. Without one, the text cannot start with a BOM either: it would be read as the file's.
  const body =
    isUtf16(encoding) || (encoding === 'utf-8' && hasBom) ? BOM + text : text.replace(/^\ufeff+/, '');
  const unrepresentable = findUnrepresentableChars(body, encoding);
  const withBreaks = (): string => {
    if (options.lineEnding !== 'keep') {
      return body.replaceAll('\n', LINE_BREAKS[options.lineEnding]);
    }
    const endings = lineEndingsOnSave(text, format);
    let line = 0;
    return body.replace(/\n/g, () => LINE_BREAKS[endings[line++]]);
  };
  return { unrepresentable, encode: () => joinParts([withBreaks()], encoding, new Set(unrepresentable)) };
}

/** The file with what was edited, and the BOM and line endings `options` ask for. */
function patched(text: string, format: TextFileFormat, { bom, lineEnding }: SaveOptions): Encoded {
  const { encoding } = format;
  const { unrepresentable, encode } = edited(text, format);
  return {
    unrepresentable,
    encode: () => {
      const bytes = encoding === 'utf-8' && bom !== 'keep' ? withBom(encode(), bom === 'add') : encode();
      return lineEnding === 'keep' ? bytes : withLineEndings(bytes, encoding, LINE_BREAKS[lineEnding]);
    },
  };
}

/** A UTF-8 file with a BOM, or without any. */
function withBom(bytes: Uint8Array, wanted: boolean): Uint8Array {
  let from = 0;
  while (startsWithBom(bytes.subarray(from), 'utf-8')) {
    from += UTF8_BOM.length;
  }
  if (!wanted) {
    return bytes.subarray(from);
  }
  return from > 0 ? bytes : joinParts([UTF8_BOM, bytes], 'utf-8', new Set());
}

/** The file with nothing but what was edited changed. */
function edited(text: string, format: TextFileFormat): Encoded {
  const { savedBytes, encoding } = format;
  if (text === format.savedText) {
    return { unrepresentable: [], encode: () => savedBytes };
  }
  const bom = format.bom ? (encoding === 'utf-8' ? UTF8_BOM.length : 2) : 0;
  const parts = textParts(text, savedBytes, encoding, bom, LINE_BREAKS[format.lineEnding]);
  const added = parts.filter((part) => typeof part === 'string').join('');
  const unrepresentable = findUnrepresentableChars(added, encoding);
  return { unrepresentable, encode: () => joinParts(parts, encoding, new Set(unrepresentable)) };
}

/** How the lines of `text` end in the file a save would write, from the first; the last one ends with the file. */
export function lineEndingsOnSave(text: string, format: TextFileFormat): LineEnding[] {
  const endings: LineEnding[] = [];
  const written = decodeBytes(edited(text, format).encode(), format.encoding);
  forEachLineEnding(written, (ending) => endings.push(ending));
  return endings;
}

function joinParts(parts: TextPart[], encoding: EncodingId, bad: ReadonlySet<string>): Uint8Array {
  const chunks = parts.map((part) =>
    typeof part === 'string'
      ? encodeText(bad.size > 0 ? replaceUnrepresentableChars(part, encoding, bad).text : part, encoding)
      : part,
  );
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * The text a document opened from a text file saves back, or null when it
 * no longer fits that file: it must still be a workbook of exactly one
 * worksheet of the kind the file opened as.
 */
export function textFileSource(doc: EditorDocument, format: TextFileFormat): string | null {
  if (!isWorkbook(doc) || doc.sheets.length !== 1 || doc.sheets[0].kind !== format.kind) {
    return null;
  }
  return doc.sheets[0].getValue(0, 0);
}
