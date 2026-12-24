// SPDX-License-Identifier: MIT
// The how-to guides (site/guides/) and the sample CSV file each one offers
// for download, read at build time by scripts/build/landing.mjs and by
// tests/site/guide-pages.test.ts. Not loaded by the browser.
//
// GUIDES is the order the guide list shows them in; each slug has a page per
// language, site/guides/<slug>.<lang>.html. SAMPLES holds each guide's file
// per language, which the build writes to landing/guides/samples/<file>
// (Japanese) or landing/en/guides/samples/<file> (English): every record
// followed by `eol`, a line break inside a quoted cell as it stands in the
// text ("\n"), in the file's encoding. The test opens each file with the
// app's own CSV reader and checks what its guide says about it: the
// encoding the app detects, the line endings, and the problems it lists.

import Encoding from 'encoding-japanese';

/** The guides, in the order the guide list shows them. */
export const GUIDES = [
  'fix-garbled-csv',
  'open-csv-without-conversion',
  'restore-leading-zeros',
  'find-import-errors',
  'keep-line-endings',
  'edit-csv-in-onedrive',
];

/** @typedef {{ file: string, encoding: 'utf-8' | 'shift_jis', eol: '\r\n' | '\n', records: string[] }} Sample */

/** @type {Record<string, Record<'ja' | 'en', Sample>>} */
export const SAMPLES = {
  // A member list in Shift_JIS (CP932), as many Japanese business systems
  // still write it. 髙 is a CP932 extension, not in plain Shift_JIS.
  'fix-garbled-csv': {
    ja: {
      file: 'members-shift-jis.csv',
      encoding: 'shift_jis',
      eol: '\r\n',
      records: [
        '会員番号,氏名,フリガナ,都道府県,備考',
        '0012,山田 太郎,ヤマダ タロウ,東京都,',
        '0013,佐藤 花子,サトウ ハナコ,大阪府,',
        '0014,髙橋 一郎,タカハシ イチロウ,北海道,「髙」は旧字体',
        '0015,渡辺 美咲,ワタナベ ミサキ,福岡県,',
        '0016,伊藤 健,イトウ ケン,愛知県,住所変更あり',
      ],
    },
    en: {
      file: 'members-shift-jis.csv',
      encoding: 'shift_jis',
      eol: '\r\n',
      records: [
        'member_id,name,kana,prefecture,note',
        '0012,山田 太郎,ヤマダ タロウ,Tokyo,',
        '0013,佐藤 花子,サトウ ハナコ,Osaka,',
        '0014,髙橋 一郎,タカハシ イチロウ,Hokkaido,髙 is a variant of 高',
        '0015,渡辺 美咲,ワタナベ ミサキ,Fukuoka,',
        '0016,伊藤 健,イトウ ケン,Aichi,New address',
      ],
    },
  },

  // Values that look like numbers or dates but are codes: each one is a
  // value a spreadsheet may read as a number or a date when it opens a CSV.
  'open-csv-without-conversion': {
    ja: {
      file: 'products.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        '商品コード,JANコード,注文番号,郵便番号,発売日,番地',
        '00123,4901234567894,20240401000012345,0600001,2024-04-01,4-5',
        '00456,4909876543214,20240402000067890,1000005,2024-04-02,1-2',
        '01789,4912345678904,20240403000099999,0010010,2024-04-03,10-11',
      ],
    },
    en: {
      file: 'products.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        'sku,barcode,order_no,zip,released,shelf',
        '00123,4901234567894,20240401000012345,02134,2024-04-01,4-5',
        '00456,4909876543214,20240402000067890,07030,2024-04-02,1-2',
        '01789,4912345678904,20240403000099999,00501,2024-04-03,10-11',
      ],
    },
  },

  // Codes whose leading zeros were lost when a spreadsheet saved the file:
  // employee numbers of six digits and postal codes of seven (five in
  // English). The longest value in each column still has every digit, so
  // the zero-padding dialog starts at the right count.
  'restore-leading-zeros': {
    ja: {
      file: 'employees-zeros-lost.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        '社員番号,氏名,部署,郵便番号',
        '123,山田 太郎,営業部,600001',
        '4567,佐藤 花子,総務部,1000005',
        '12,髙橋 一郎,開発部,10010',
        '100234,渡辺 美咲,営業部,5300001',
        '5,伊藤 健,経理部,9800811',
      ],
    },
    en: {
      file: 'employees-zeros-lost.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        'employee_id,name,department,zip',
        '123,Taro Yamada,Sales,2134',
        '4567,Hanako Sato,Admin,7030',
        '12,Ichiro Takahashi,Engineering,501',
        '100234,Misaki Watanabe,Sales,10001',
        '5,Ken Ito,Accounting,94105',
      ],
    },
  },

  // Rows an import rejects: three structural problems the app lists when
  // it opens the file (rows 4, 5 and 8), and two value problems it does not
  // (a full-width digit in row 6, a blank quantity in row 7).
  'find-import-errors': {
    ja: {
      file: 'orders-with-errors.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        '注文番号,商品名,数量,単価',
        '1001,ボールペン,10,120',
        '1002,ノート A4,5,300',
        '1003,"クリアファイル"10枚組,3,450',
        '1004,付箋,2,1,200',
        '1005,マーカー 3色,４,180',
        '1006,のり,,90',
        '1007,ホチキス "中",1,650',
        '1008,消しゴム,8,80',
      ],
    },
    en: {
      file: 'orders-with-errors.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        'order_no,item,qty,unit_price',
        '1001,Ballpoint pen,10,120',
        '1002,A4 notebook,5,300',
        '1003,"Clear folder"pack of 10,3,450',
        '1004,Sticky notes,2,1,200',
        '1005,Marker 3 colours,４,180',
        '1006,Glue stick,,90',
        '1007,Stapler "mini",1,650',
        '1008,Eraser,8,80',
      ],
    },
  },

  // Records end with CRLF; a line break inside a quoted cell is a bare LF,
  // as a cell with several lines is often written.
  'keep-line-endings': {
    ja: {
      file: 'inquiries-crlf.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        '受付番号,受付日,件名,内容',
        '2001,2024-04-01,配送について,"届いた箱が濡れていました。\n交換をお願いします。"',
        '2002,2024-04-02,請求書の再発行,4月分の請求書をもう一度送ってください。',
        '2003,2024-04-03,住所の変更,"新しい住所:\n東京都千代田区千代田1-1"',
      ],
    },
    en: {
      file: 'inquiries-crlf.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        'ticket,received,subject,message',
        '2001,2024-04-01,Delivery,"The box arrived wet.\nPlease send a replacement."',
        '2002,2024-04-02,Invoice,Please send the April invoice again.',
        '2003,2024-04-03,New address,"Please use:\n1-1 Chiyoda, Tokyo"',
      ],
    },
  },

  // A stock list several people keep in a shared folder: the page changes
  // one count, so everything else in the file has to stay as it was.
  'edit-csv-in-onedrive': {
    ja: {
      file: 'stock-list.csv',
      encoding: 'shift_jis',
      eol: '\r\n',
      records: [
        '品番,品名,棚,在庫数,担当',
        '00120,コピー用紙 A4,A-1,12,佐藤',
        '00121,クリアファイル,A-2,40,田中',
        '00305,ホチキス,B-1,8,佐藤',
        '00310,付箋,B-2,25,鈴木',
      ],
    },
    en: {
      file: 'stock-list.csv',
      encoding: 'utf-8',
      eol: '\r\n',
      records: [
        'sku,item,shelf,in_stock,owner',
        '00120,Copy paper A4,A-1,12,Sato',
        '00121,Clear folder,A-2,40,Tanaka',
        '00305,Stapler,B-1,8,Sato',
        '00310,Sticky notes,B-2,25,Suzuki',
      ],
    },
  },
};

/** The text of a sample file: each record followed by its line ending. */
export function sampleText(sample) {
  return sample.records.map((record) => record + sample.eol).join('');
}

/** The bytes of a sample file, in its encoding (Shift_JIS as CP932, as Windows writes it). */
export function sampleBytes(sample) {
  const to = sample.encoding === 'shift_jis' ? 'SJIS' : 'UTF8';
  return Uint8Array.from(
    Encoding.convert(Encoding.stringToCode(sampleText(sample)), { to, from: 'UNICODE' }),
  );
}
