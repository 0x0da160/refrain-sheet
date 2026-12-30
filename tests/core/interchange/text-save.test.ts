// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { decodeBytes, encodeText, type EncodingId } from '../../../src/core/csv/encoding';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../../src/core/csv/serializer';
import { lineEndingsOnSave, saveTextFile, textFileFormat } from '../../../src/core/interchange/text-file';

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));
const shown = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

/** Saves `edited(text)` into a file of `bytes` (one character per byte) and gives the bytes written. */
function save(
  bytes: string,
  edited: (text: string) => string,
  encoding: EncodingId = 'utf-8',
): { file: string; unrepresentable: string[] } {
  const format = textFileFormat('text', encoding, latin1(bytes));
  const { unrepresentable, encode } = saveTextFile(edited(format.savedText), format);
  return { file: shown(encode()), unrepresentable };
}

describe('saving an edited text file: line endings', () => {
  it('leaves the line endings of a mixed file as they are, also of the line that was edited', () => {
    const file = 'one\r\ntwo\nthree\rfour\r\nfive';
    expect(save(file, (text) => text.replace('two', '2')).file).toBe('one\r\n2\nthree\rfour\r\nfive');
    expect(save(file, (text) => text.replace('three', '3')).file).toBe('one\r\ntwo\n3\rfour\r\nfive');
    expect(save(file, (text) => text.replace('five', '5')).file).toBe('one\r\ntwo\nthree\rfour\r\n5');
  });

  it('ends a new line as the line above it ends', () => {
    const file = 'one\r\ntwo\nthree\r\nfour\r\n';
    expect(save(file, (text) => text.replace('two', 'two\nnew')).file).toBe(
      'one\r\ntwo\nnew\nthree\r\nfour\r\n',
    );
    expect(save(file, (text) => text.replace('one', 'one\nnew')).file).toBe(
      'one\r\nnew\r\ntwo\nthree\r\nfour\r\n',
    );
    // At the top there is no line above: as most lines of the file end.
    expect(save('a\nb\r\nc\r\n', (text) => `new\n${text}`).file).toBe('new\r\na\nb\r\nc\r\n');
  });

  it('adds and removes the line ending at the end of the file', () => {
    expect(save('one\r\ntwo', (text) => `${text}\n`).file).toBe('one\r\ntwo\r\n');
    expect(save('one\r\ntwo', (text) => `${text}\nthree`).file).toBe('one\r\ntwo\r\nthree');
    expect(save('one\r\ntwo\r\n', (text) => text.trimEnd()).file).toBe('one\r\ntwo');
    expect(save('one\r\ntwo', (text) => text.split('\n')[0]).file).toBe('one');
    expect(save('one\r\ntwo\r\n', () => '').file).toBe('');
  });

  it('counts the endings: which most lines have, and whether any other is there', () => {
    const format = (bytes: string) => textFileFormat('text', 'utf-8', latin1(bytes));
    expect(format('a\r\nb\nc\r\n')).toMatchObject({ lineEnding: 'crlf', mixedLineEndings: true });
    expect(format('a\r\nb\r\n')).toMatchObject({ lineEnding: 'crlf', mixedLineEndings: false });
    expect(format('a\rb\r')).toMatchObject({ lineEnding: 'cr', mixedLineEndings: false });
    expect(format('a')).toMatchObject({ lineEnding: 'lf', mixedLineEndings: false });
  });

  it('tells how each line will end before the file is written', () => {
    const format = textFileFormat('text', 'shift_jis', latin1('a\r\n\x82\xa0\nc\r\n\rd'));
    expect(lineEndingsOnSave(format.savedText, format)).toEqual(['crlf', 'lf', 'crlf', 'cr']);
    expect(lineEndingsOnSave(format.savedText.replace('あ', 'あ\nい'), format)).toEqual([
      ...['crlf', 'lf', 'lf', 'crlf', 'cr'],
    ]);
    expect(lineEndingsOnSave('a', format)).toEqual([]);
  });
});

describe('saving an edited text file: bytes that are no character', () => {
  const broken = 'first\n\xe3\x81 broken \xff\nlast\n';

  it('knows a file that has them', () => {
    expect(textFileFormat('text', 'utf-8', latin1(broken)).undecodable).toBe(true);
    expect(textFileFormat('text', 'utf-8', latin1('whole')).undecodable).toBe(false);
  });

  it('keeps them on a line that was not edited, and around an edit on their own line', () => {
    expect(save(broken, (text) => text.replace('first', '1st')).file).toBe(broken.replace('first', '1st'));
    expect(save(broken, (text) => text.replace('broken', 'cut')).file).toBe(broken.replace('broken', 'cut'));
    expect(
      save(broken, (text) => text.replace('\n\ufffd broken \ufffd', '\nX\ufffd brown \ufffd!')).file,
    ).toBe('first\nX\xe3\x81 brown \xff!\nlast\n');
  });

  it('keeps them when their line is split, joined, moved or copied', () => {
    expect(save(broken, (text) => text.replace(' broken ', '\n')).file).toBe('first\n\xe3\x81\n\xff\nlast\n');
    expect(save(broken, (text) => text.replace('first\n', 'first')).file).toBe(
      broken.replace('first\n', 'first'),
    );
    expect(save(broken, (text) => text.trimEnd().split('\n').reverse().join('\n')).file).toBe(
      'last\n\xe3\x81 broken \xff\nfirst',
    );
    expect(save(broken, (text) => text + text).file).toBe(broken + broken);
  });

  it('gives them up where new text after them would be read with them', () => {
    // 0x81 0x82 is ≠ in Shift_JIS, and あ is 0x82 0xA0.
    const file = '\x82\xa0\x81\r\n';
    expect(save(file, (text) => text.replace('\ufffd', '\ufffd!'), 'shift_jis').file).toBe(
      '\x82\xa0\x81!\r\n',
    );
    expect(save(file, (text) => text.replace('\ufffd', '\ufffdあ'), 'shift_jis')).toEqual({
      file: '\x82\xa0&#65533;\x82\xa0\r\n',
      unrepresentable: ['\ufffd'],
    });
  });

  it('writes nothing in place of ones that were deleted', () => {
    expect(save(broken, (text) => text.replaceAll('\ufffd', '')).file).toBe('first\n broken \nlast\n');
  });

  it('does not ask about them in an encoding that has no U+FFFD', () => {
    // 0x85 0x9F is no character in Shift_JIS.
    const file = '\x82\xa0\x85\x9f\r\n\x82\xa2\r\n';
    expect(save(file, (text) => text.replace('い', 'う'), 'shift_jis')).toEqual({
      file: '\x82\xa0\x85\x9f\r\n\x82\xa4\r\n',
      unrepresentable: [],
    });
    expect(save(file, (text) => text.replace('い', '😀'), 'shift_jis')).toEqual({
      file: '\x82\xa0\x85\x9f\r\n&#128512;\r\n',
      unrepresentable: ['😀'],
    });
  });

  it('keeps which of two codes for one character was written', () => {
    // 髙 is 0xFBFC, and in files from some systems 0xEEE0.
    const file = '\xee\xe0\x8b\xb4\r\n\x82\xa0\r\n';
    expect(save(file, (text) => text.replace('あ', 'い'), 'shift_jis').file).toBe(
      '\xee\xe0\x8b\xb4\r\n\x82\xa2\r\n',
    );
    expect(save(file, (text) => text.replace('橋', '木'), 'shift_jis').file).toBe(
      '\xee\xe0\x96\xd8\r\n\x82\xa0\r\n',
    );
  });
});

/** A small repeatable random number generator (mulberry32). */
function randomFrom(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

describe('saving a text file with options', () => {
  /** Saves `edited(text)` with `options`, and gives what the file is then. */
  function saveWith(
    options: Partial<SaveOptions>,
    bytes: Uint8Array,
    encoding: EncodingId = 'utf-8',
    edited: (text: string) => string = (text) => text,
  ) {
    const format = textFileFormat('text', encoding, bytes);
    const save = saveTextFile(edited(format.savedText), format, { ...KEEP_SAVE_OPTIONS, ...options });
    const file = save.encode();
    return { ...save.written(file), unrepresentable: save.unrepresentable, file: shown(file) };
  }
  const utf8 = (text: string): string => shown(encodeText(text, 'utf-8'));

  it('gives every line the chosen ending and leaves all other bytes, also those that are no character', () => {
    const mixed = latin1('a\r\nb\x81\nc\r\r\n\xe3\x81\r\n');
    expect(saveWith({ lineEnding: 'lf' }, mixed).file).toBe('a\nb\x81\nc\n\n\xe3\x81\n');
    expect(saveWith({ lineEnding: 'crlf' }, mixed).file).toBe('a\r\nb\x81\r\nc\r\n\r\n\xe3\x81\r\n');
    expect(saveWith({ lineEnding: 'cr' }, mixed)).toMatchObject({
      file: 'a\rb\x81\rc\r\r\xe3\x81\r',
      lineEnding: 'cr',
      mixedLineEndings: false,
      undecodable: true,
    });
    // Together with an edit: only its line is written anew.
    expect(saveWith({ lineEnding: 'lf' }, mixed, 'utf-8', (text) => text.replace('a', 'あ\nい')).file).toBe(
      `${utf8('あ\nい')}\nb\x81\nc\n\n\xe3\x81\n`,
    );
  });

  it.each(['utf-16le', 'utf-16be'] as const)(
    'changes the line endings of a %s file and keeps its BOM',
    (id) => {
      // The two characters hold the bytes of a CR and an LF.
      const text = '\ufeffa\u0d0a\r\n\u0a0d\n';
      expect(saveWith({ lineEnding: 'lf', bom: 'remove' }, encodeText(text, id), id).file).toBe(
        shown(encodeText('\ufeffa\u0d0a\n\u0a0d\n', id)),
      );
    },
  );

  it('adds and removes the BOM of a UTF-8 file', () => {
    expect(saveWith({ bom: 'add' }, latin1('a\r\n\x81'))).toMatchObject({
      file: '\xef\xbb\xbfa\r\n\x81',
      bom: true,
    });
    const marked = latin1('\xef\xbb\xbfa\r\n\x81');
    expect(saveWith({ bom: 'add' }, marked).file).toBe(shown(marked));
    expect(saveWith({ bom: 'remove' }, marked)).toMatchObject({ file: 'a\r\n\x81', bom: false });
    // A second one would be read as the BOM of the file.
    expect(saveWith({ bom: 'remove' }, latin1(`\xef\xbb\xbf${shown(marked)}`)).bom).toBe(false);
  });

  it('writes the file in another encoding, each line with the ending it has', () => {
    const text = '日本語\r\nｱ～\n終わり';
    const sjis = encodeText(text, 'shift_jis');
    expect(saveWith({ encoding: 'utf-8' }, sjis, 'shift_jis')).toMatchObject({
      encoding: 'utf-8',
      bom: false,
      file: utf8(text),
    });
    expect(saveWith({ encoding: 'utf-8', bom: 'add', lineEnding: 'lf' }, sjis, 'shift_jis').file).toBe(
      utf8(`\ufeff${text.replaceAll('\r', '')}`),
    );
    // UTF-16 always gets a BOM, and leaving it takes the BOM to UTF-8, unless it is to be removed.
    const utf16 = saveWith({ encoding: 'utf-16le' }, sjis, 'shift_jis');
    expect(utf16).toMatchObject({ bom: true, file: shown(encodeText(`\ufeff${text}`, 'utf-16le')) });
    expect(saveWith({ encoding: 'utf-8' }, utf16.savedBytes, 'utf-16le').file).toBe(utf8(`\ufeff${text}`));
    expect(saveWith({ encoding: 'utf-8', bom: 'remove' }, utf16.savedBytes, 'utf-16le').file).toBe(
      utf8(text),
    );
    expect(saveWith({ encoding: 'shift_jis' }, utf16.savedBytes, 'utf-16le').file).toBe(shown(sjis));
  });

  it('asks about what the chosen encoding cannot hold, not about what the old one cannot', () => {
    const sjis = encodeText('a\r\nb', 'shift_jis');
    const typed = (text: string): string => text.replace('b', '😀');
    expect(saveWith({ encoding: 'utf-8' }, sjis, 'shift_jis', typed)).toMatchObject({
      unrepresentable: [],
      file: utf8('a\r\n😀'),
    });
    expect(saveWith({ encoding: 'euc-jp' }, sjis, 'shift_jis', typed)).toMatchObject({
      unrepresentable: ['😀'],
      file: 'a\r\n&#128512;',
    });
  });

  it('writes bytes that are no character as U+FFFD in another encoding', () => {
    const { savedBytes, undecodable } = saveWith({ encoding: 'utf-16be' }, latin1('a\x81b'));
    expect([undecodable, decodeBytes(savedBytes, 'utf-16be')]).toEqual([false, 'a\ufffdb']);
  });

  it('remembers the chosen line ending while the file has a single line', () => {
    const single = saveWith({ lineEnding: 'crlf' }, latin1('a'));
    expect(single).toMatchObject({ file: 'a', lineEnding: 'crlf' });
    const again = saveTextFile('a!', single);
    const kept = again.written(again.encode());
    expect(shown(saveTextFile('a!\nb', kept).encode())).toBe('a!\r\nb');
  });
});

describe('saving an edited text file: any file, any edit', () => {
  const ROUNDS = 1500;
  const PIECES = ['a', 'b', ' ', '\n', '\n', 'あ', '橋', 'ｱ', '😀', '\ufeff'];

  it.each<EncodingId>(['utf-8', 'shift_jis', 'euc-jp', 'utf-16le', 'utf-16be'])(
    '%s: the file holds the new text, and lines that were not edited keep their bytes',
    (encoding) => {
      const random = randomFrom(encoding.length);
      // Of its own, so that the files and edits above do not depend on the options tried on them.
      const choose = randomFrom(encoding.length);
      const wide = encoding.startsWith('utf-16');
      // Node reads these three in EUC-JP in its own way; browsers follow the standard.
      const strays = [0xa1, 0xe3, 0xd8, 0xdc, 0xf0, 0xff].concat(
        encoding === 'euc-jp' ? [] : [0x80, 0x81, 0x8f],
      );
      for (let round = 0; round < ROUNDS; round++) {
        // Lines of whole characters and stray bytes, each its own so that it can be followed.
        const chunks: Uint8Array[] = [];
        const lines: string[] = [];
        const lineCount = 1 + random(6);
        for (let i = 0; i < lineCount; i++) {
          chunks.push(encodeText(`${i}:`, encoding));
          for (let n = random(5); n > 0; n--) {
            const char = PIECES[random(PIECES.length)];
            if (random(3) === 0) {
              const stray = () => strays[random(strays.length)];
              chunks.push(Uint8Array.from(wide ? [stray(), stray()] : [stray()]));
            } else if (char !== '\n' && !(encoding !== 'utf-8' && !wide && /[😀\ufeff]/u.test(char))) {
              chunks.push(encodeText(char, encoding));
            }
          }
          const written = chunks.map(shown).join('');
          lines.push(written.slice(written.search(encoding === 'utf-16be' ? `\\0${i}\\0:` : `${i}\0?:`)));
          if (i < lineCount - 1) chunks.push(encodeText(['\n', '\r\n', '\r'][random(3)], encoding));
        }
        const bytes = Uint8Array.from(chunks.flatMap((chunk) => [...chunk]));
        const format = textFileFormat('text', encoding, bytes);
        const chars = Array.from(format.savedText);
        for (let edits = 1 + random(3); edits > 0; edits--) {
          const at = random(chars.length + 1);
          const added = random(2) === 0 ? [] : [PIECES[random(encoding === 'utf-8' || wide ? 9 : 8)]];
          chars.splice(at, random(3), ...added);
        }
        const edited = chars.join('');
        const { unrepresentable, encode } = saveTextFile(edited, format);
        const saved = encode();
        const context = `${encoding} ${round}: ${shown(bytes)} -> ${JSON.stringify(edited)}`;
        const after = textFileFormat('text', encoding, saved);
        if (format.bom === after.bom) {
          const held = unrepresentable.reduce(
            (text, c) => text.replaceAll(c, `&#${c.codePointAt(0)};`),
            edited,
          );
          // A broken character is written as a reference only where new text follows it.
          expect(after.savedText.replaceAll('&#65533;', '\ufffd'), context).toBe(
            held.replaceAll('&#65533;', '\ufffd'),
          );
        }
        const kept = edited.split('\n');
        format.savedText.split('\n').forEach((line, i) => {
          if (kept.includes(line)) expect(shown(saved), `${context}, line ${i}`).toContain(lines[i]);
        });

        // With another line ending, the same file but for its line endings.
        const lineEnding = (['lf', 'crlf', 'cr'] as const)[choose(3)];
        const ended = saveTextFile(edited, format, { ...KEEP_SAVE_OPTIONS, lineEnding });
        const { savedText, bom } = after;
        const expected = { savedText, bom, lineEnding, mixedLineEndings: false };
        expect(ended.written(ended.encode()), context).toMatchObject(expected);
        // In another encoding, the new text, each line ending as it would have in the old one.
        const target = (['utf-8', 'shift_jis', 'euc-jp', 'utf-16le', 'utf-16be'] as const)[choose(5)];
        if (target !== encoding && !edited.startsWith('\ufeff')) {
          const turned = saveTextFile(edited, format, { ...KEEP_SAVE_OPTIONS, encoding: target });
          const written = turned.written(turned.encode());
          expect(written.savedText, `${context} in ${target}`).toBe(
            turned.unrepresentable.reduce((text, c) => text.replaceAll(c, `&#${c.codePointAt(0)};`), edited),
          );
          expect(lineEndingsOnSave(written.savedText, written), context).toEqual(
            lineEndingsOnSave(edited, format),
          );
        }
      }
    },
  );
});
