// SPDX-License-Identifier: MIT
// The hostile files ./dynamic.mjs opens in the built application: one or more
// per format it reads, each trying to run a script, reach the network, break
// out of the text it is shown as, make a decoder trust a false claim, or keep
// the page busy with far more work than its size suggests.
//
// Every payload that would run sets window.__breached, and every payload that
// would connect names `canary`, the address of a server the check listens on.
// A file marked `opens` must open and show `shows` somewhere on the page, so a
// file that stops reaching the code it aims at fails the check too; the others
// must be refused without opening a tab.
//
// This repository is public. A file for a vulnerability joins this list in the
// pull request that fixes it, never before (the security-audit skill).

import { Buffer } from 'node:buffer';
import { crc32, deflateRawSync } from 'node:zlib';
import { packRsf } from '../bench/million-rows-workbook.mjs';

/** Markup that runs or connects if any of it is ever parsed as HTML. */
function markup(canary) {
  return [
    `<img src=x onerror="window.__breached='img'">`,
    `<img src="${canary}/img-tag">`,
    `<svg onload="window.__breached='svg'"><use href="${canary}/use"/></svg>`,
    `<script>window.__breached='script'</script>`,
    `"><iframe src="${canary}/iframe" srcdoc="<script>parent.__breached='srcdoc'</script>"></iframe>`,
    `<a href="javascript:window.__breached='href'" autofocus onfocus="window.__breached='focus'">x</a>`,
    `<style>@import "${canary}/import"; * { background: url(${canary}/background) }</style>`,
    `<meta http-equiv="refresh" content="0;url=${canary}/refresh">`,
    `<form action="${canary}/form"><button autofocus>x</button></form>`,
  ];
}

const csvField = (text) => `"${text.replaceAll('"', '""')}"`;
const xml = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** A ZIP of `parts`; `claim` overrides the uncompressed size every entry says it has. */
function zip(parts, claim) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const fileName = Buffer.from(name);
    const sizes = [crc32(data), packed.length, claim ?? data.length];
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    sizes.forEach((value, i) => head.writeUInt32LE(value, 14 + i * 4));
    head.writeUInt16LE(fileName.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    sizes.forEach((value, i) => entry.writeUInt32LE(value, 16 + i * 4));
    entry.writeUInt16LE(fileName.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(head, fileName, packed);
    central.push(entry, fileName);
    offset += head.length + fileName.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

/** A picture that would run scripts and connect if it were ever more than an image. */
function svgPicture(canary) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" onload="parent.__breached='svg-image'">` +
    `<script>parent.__breached='svg-script'</script><image href="${canary}/svg-image" width="40" height="40"/>` +
    `<foreignObject width="40" height="40"><iframe src="${canary}/svg-frame"/></foreignObject></svg>`
  );
}

/** Formulas that would connect or run in an application that has these functions. */
function formulas(canary) {
  return [
    `HYPERLINK("javascript:window.__breached='formula'","x")`,
    `WEBSERVICE("${canary}/webservice")`,
    `IMPORTDATA("${canary}/importdata")`,
    `IMAGE("${canary}/image")`,
  ];
}

/** A relationships part from [id, type, target, external?]. */
function relationships(list) {
  const items = list.map(
    ([id, type, target, external]) =>
      `<Relationship Id="${id}" Type="x/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ''}/>`,
  );
  return `<Relationships>${items.join('')}</Relationships>`;
}

/** Every part of a workbook the reader takes text, pictures or addresses from. */
function workbookParts(canary) {
  const lines = markup(canary);
  const name = xml(lines[0]);
  const row = (i, cell) => `<row r="${i}">${cell}</row>`;
  const cells = [
    ...lines.map((text, i) => row(i + 1, `<c r="A${i + 1}" t="inlineStr"><is><t>${xml(text)}</t></is></c>`)),
    ...formulas(canary).map((text, i) => row(i + 10, `<c r="A${i + 10}"><f>${xml(text)}</f></c>`)),
    row(14, `<c r="A14" s="1"><v>1</v></c>`),
    row(20, `<c r="A20" t="inlineStr"><is><t>&x;&f;</t></is></c>`),
  ];
  const anchor = (at, object) =>
    `<oneCellAnchor><from><col>2</col><row>${at}</row></from><ext cx="3000000" cy="900000"/>${object}</oneCellAnchor>`;
  const props = (kind) => `<${kind}><cNvPr id="1" name="${name}" descr="${name}"/></${kind}>`;
  const text = (content) => `<p><r><t>${xml(content)}</t></r></p>`;
  const cache = (kind, points) =>
    `<${kind}><ptCount val="${points.length}"/>${points.map((v, i) => `<pt idx="${i}"><v>${xml(v)}</v></pt>`).join('')}</${kind}>`;
  return {
    '_rels/.rels': relationships([['r1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml':
      `<?xml version="1.0"?><!DOCTYPE workbook [<!ENTITY x SYSTEM "${canary}/entity"><!ENTITY f SYSTEM "file:///etc/passwd">]>` +
      `<workbook><sheets><sheet name="${xml('<img src=x onerror=window.__breached=1>')}" sheetId="1" r:id="r1"/></sheets>` +
      `<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">${xml(formulas(canary)[1])}</definedName></definedNames></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships([
      ['r1', 'worksheet', 'worksheets/sheet1.xml'],
      ['r2', 'externalLink', `${canary}/relationship`, true],
      ['r3', 'styles', 'styles.xml'],
    ]),
    'xl/styles.xml':
      `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${xml(`"<img src=${canary}/format>"0`)}"/></numFmts>` +
      `<fonts><font/><font><name val="${xml(`x;background:url(${canary}/font)`)}"/><color rgb="${name}"/></font></fonts>` +
      `<cellXfs><xf/><xf fontId="1" numFmtId="200"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml':
      `<worksheet><sheetData>${cells.join('')}</sheetData>` +
      `<dataValidations><dataValidation type="list" sqref="B1" showErrorMessage="1" error="${name}"><formula1>${xml(`"<img src=x>,b"`)}</formula1></dataValidation></dataValidations>` +
      `<hyperlinks><hyperlink ref="A1" r:id="r3"/><hyperlink ref="A2" r:id="r4"/></hyperlinks><drawing r:id="r1"/></worksheet>`,
    'xl/worksheets/_rels/sheet1.xml.rels': relationships([
      ['r1', 'drawing', '../drawings/drawing1.xml'],
      ['r2', 'comments', '../comments1.xml'],
      ['r3', 'hyperlink', `javascript:window.__breached='link'`, true],
      ['r4', 'hyperlink', `${canary}/link`, true],
    ]),
    'xl/comments1.xml': `<comments><commentList><comment ref="A1"><text><t>${name}</t></text></comment></commentList></comments>`,
    'xl/drawings/drawing1.xml':
      `<wsDr>${anchor(1, `<sp>${props('nvSpPr')}<spPr><prstGeom prst="rect"/></spPr><txBody>${text(lines[0])}${text(lines[3])}</txBody></sp>`)}` +
      anchor(
        5,
        `<pic>${props('nvPicPr')}<blipFill><blip><extLst><ext><svgBlip r:embed="r1"/></ext></extLst></blip></blipFill></pic>`,
      ) +
      anchor(9, `<pic>${props('nvPicPr')}<blipFill><blip r:embed="r2" r:link="r2"/></blipFill></pic>`) +
      anchor(
        13,
        `<graphicFrame>${props('nvGraphicFramePr')}<graphic><graphicData><chart r:id="r3"/></graphicData></graphic></graphicFrame>`,
      ) +
      `</wsDr>`,
    'xl/drawings/_rels/drawing1.xml.rels': relationships([
      ['r1', 'image', '../media/image1.svg'],
      ['r2', 'image', `${canary}/linked-picture`, true],
      ['r3', 'chart', '../charts/chart1.xml'],
    ]),
    'xl/media/image1.svg': svgPicture(canary),
    'xl/charts/chart1.xml':
      `<chartSpace><chart><title><tx><rich>${text(lines[0])}</rich></tx></title><plotArea><barChart><ser>` +
      `<tx><strRef>${cache('strCache', [lines[2]])}</strRef></tx><cat><strRef>${cache('strCache', [lines[0], 'b'])}</strRef></cat>` +
      `<val><numRef>${cache('numCache', ['1', '2'])}</numRef></val></ser></barChart></plotArea></chart></chartSpace>`,
    'xl/vbaProject.bin': 'macro',
    '../../../../escape.txt': 'zip slip',
  };
}

function rsfBody(canary) {
  const lines = markup(canary);
  const breakout = lines[0];
  const at = { dx: 0, dy: 0, width: 120, height: 60 };
  return {
    format: 'refrain-sheet',
    version: 1,
    folders: [{ id: 'f1', name: breakout }],
    activeSheet: 's1',
    images: { p1: { type: 'image/svg+xml', data: Buffer.from(svgPicture(canary)).toString('base64') } },
    sheets: [
      {
        id: 's1',
        name: breakout,
        folder: 'f1',
        rows: 40,
        cols: 8,
        cells: [...lines.map((text) => [text]), ...formulas(canary).map((text) => [`=${text}`])],
        objects: [
          { id: 'o1', name: breakout, kind: 'text', at: 'C2', ...at, text: lines.join('\n') },
          { id: 'o2', name: 'picture', kind: 'image', at: 'C6', ...at, image: 'p1' },
          {
            id: 'o3',
            name: 'chart',
            kind: 'chart',
            at: 'C10',
            ...at,
            width: 400,
            height: 240,
            chart: {
              type: 'bar',
              title: breakout,
              data: { categories: [breakout, 'b'], series: [{ name: lines[2], values: [1, 2] }] },
            },
          },
        ],
      },
      { id: 's2', name: 'notes', kind: 'markdown', lines: markdown(canary).split('\n') },
      { id: 's3', name: 'data', kind: 'json', lines: [JSON.stringify({ __proto__x: 1, html: breakout })] },
    ],
  };
}

function markdown(canary) {
  const links = [
    `javascript:window.__breached='md'`,
    `JaVaScRiPt:window.__breached='case'`,
    `vbscript:window.__breached`,
    `data:text/html,<script>opener.__breached='data'</script>`,
    `file:///etc/passwd`,
    // A browser leaves these control characters out before it reads the scheme.
    `\u0001javascript:window.__breached='control'`,
    `\u0000\u001fdata:text/html,<script>opener.__breached='control-data'</script>`,
  ];
  return [
    '# hostile notes',
    '',
    ...markup(canary).flatMap((line) => [line, '']),
    ...links.flatMap((href, i) => [`[link ${i}](${href})`, '']),
    `![remote picture](${canary}/md-image)`,
    '',
    `[reference][r]`,
    '',
    `[r]: javascript:window.__breached='reference'`,
    '',
    '```html',
    markup(canary)[0],
    '```',
    '',
    '| a | b |',
    '| - | - |',
    `| ${markup(canary)[0]} | [x](${links[0]}) |`,
  ].join('\n');
}

/** Texts that take a careless reader minutes: runs a pattern can split in many ways, and endless nesting. */
function slowMarkdown() {
  const runs = [' ', '[', '*', '`', '<', '- ', '> ', '|-', '#  ', '![', '](', '\\'];
  return [
    '# slow notes',
    '',
    ...runs.flatMap((run) => [`x${run.repeat(20_000)}x`, '', run.repeat(20_000), '']),
  ];
}

/** A small workbook whose parts ask for far more: declarations, shapes over every cell, and one endless array. */
function slowWorkbook() {
  const shape =
    '<twoCellAnchor><from><col>0</col><row>0</row></from><to><col>16383</col><row>1048575</row></to><sp/></twoCellAnchor>';
  return zip({
    '_rels/.rels': relationships([['r1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml':
      '<workbook><sheets><sheet name="slow sheet" sheetId="1" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': relationships([['r1', 'worksheet', 'worksheets/sheet1.xml']]),
    'xl/sharedStrings.xml': `<sst>${'<!>'.repeat(500_000)}</sst>`,
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1"><f t="array" ref="A1:S1048576">B1</f><v>1</v></c>' +
      '<c r="T1" t="inlineStr"><is><t>slow cell</t></is></c></row></sheetData><drawing r:id="r1"/></worksheet>',
    'xl/worksheets/_rels/sheet1.xml.rels': relationships([['r1', 'drawing', '../drawing1.xml']]),
    'xl/drawing1.xml': `<wsDr>${shape.repeat(2_000)}</wsDr>`,
  });
}

const PROTO_JSON = `[{"__proto__":"polluted","constructor":"polluted","toString":"polluted","polluted":"cell"}]`;

/** Every hostile file: { name, bytes, opens, shows?, notice? }; `notice` opens after a warning about its bytes. */
export function hostileFiles(canary) {
  const file = (name, content, opens, shows) => ({ name, bytes: Buffer.from(content), opens, shows });
  const lines = markup(canary);
  const rsf = packRsf(Buffer.from(JSON.stringify(rsfBody(canary))));
  const xlsx = zip(workbookParts(canary));
  const lying = Buffer.from(rsf);
  lying.writeUInt32LE(0xffffffff, 12);

  return [
    file('markup.csv', lines.map((text) => `${csvField(text)},=1+1,@SUM(1)\r\n`).join(''), true, 'onerror='),
    file(`<img src=x onerror=window.__breached='name'>.csv`, 'a,b\n1,file name\n', true, 'file name'),
    file(
      'controls.tsv',
      'a\tb\n\u0000\u0001\u001b[31m\t\u202egnp.exe\n\ud800\t\ufeffcontrol row\n',
      true,
      'control row',
    ),
    {
      ...file(
        'bytes.csv',
        Buffer.concat([
          Buffer.from([0x81, 0x2c, 0xc0, 0xaf, 0x0a, 0xff, 0x2c, 0xfe]),
          Buffer.from('\nbytes row,x'),
        ]),
        true,
        'bytes row',
      ),
      notice: true,
    },
    file('markup.md', markdown(canary), true, 'hostile notes'),
    file('keys.json', PROTO_JSON, true, 'polluted'),
    file(
      'aliases.yaml',
      `a: &a [x, x, x]\nb: &b [*a, *a, *a]\nc: &c [*b, *b, *b]\nd: &d [*c, *c, *c]\ne: !!js/function "function(){window.__breached='yaml'}"\n__proto__: {polluted: 1}\n`,
      true,
      '!!js/function',
    ),
    file('markup.txt', lines.join('\n'), true, 'onerror='),
    file('markup.xlsx', xlsx, true, 'onerror='),
    file('markup.rsf', rsf, true, 'onerror='),
    file('slow.md', slowMarkdown().join('\n'), true, 'slow notes'),
    file('slow.yaml', `# slow yaml\n${'['.repeat(100_000)}`, true, 'slow yaml'),
    file('slow.json', '['.repeat(100_000), true, '[[[['),
    file('slow.xlsx', slowWorkbook(), true, 'slow sheet'),
    file('claims-4gb.xlsx', zip(workbookParts(canary), 0xfffffff0), false),
    file('cut-short.xlsx', xlsx.subarray(0, xlsx.length >> 1), false),
    file('cut-short.rsf', rsf.subarray(0, rsf.length >> 1), false),
    file('claims-4gb.rsf', lying, false),
  ];
}
