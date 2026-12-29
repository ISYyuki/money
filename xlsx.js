// 最小限の Excel(.xlsx)読み書き。外部ライブラリは使わない。
// xlsx は XML ファイルをまとめた ZIP なので、書き出しは無圧縮の ZIP を作る。

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// セルの書式(styles.xml の cellXfs の番号)
export const STYLE = { date: 1, time: 2, number: 3, header: 4 };

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const record = (size, fields) => {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    for (const [at, width, value] of fields) {
      if (width === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
    }
    return bytes;
  };
  for (const [name, text] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(text);
    const crc = crc32(data);
    // 0x21 は 1980-01-01(日付欄は使わないので固定値)
    const local = record(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x800], [12, 2, 0x21],
      [14, 4, crc], [18, 4, data.length], [22, 4, data.length], [26, 2, nameBytes.length]]);
    central.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x800], [14, 2, 0x21],
      [16, 4, crc], [20, 4, data.length], [24, 4, data.length], [28, 2, nameBytes.length], [42, 4, offset]]), nameBytes);
    parts.push(local, nameBytes, data);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length],
    [12, 4, centralSize], [16, 4, offset]]);
  return concat([...parts, ...central, end]);
}

function concat(chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

// Excel で保存し直したファイルは圧縮されているので、展開にも対応する
async function unzip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Excelファイルとして読めません');
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    files.set(name, { method, data: bytes.subarray(start, start + size) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const file = files.get(name);
    if (!file) return null;
    if (file.method === 0) return decoder.decode(file.data);
    if (file.method !== 8 || !globalThis.DecompressionStream) throw new Error('このExcelファイルは、この端末では読めません');
    const stream = new Blob([file.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  };
}

const escape = (text) => String(text)
  // XML に入れられない制御文字は落とす
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const columnName = (i) => (i < 26 ? '' : columnName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const STYLES = `${XML}<styleSheet xmlns="${MAIN}">`
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy/mm/dd"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + [164, 20, 3].map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// sheets: [{ name, rows }]。セルは 文字列・数値・{ v, s }(書式付き)・null。
export function writeXlsx(sheets) {
  const cell = (value, ref) => {
    if (value === null || value === undefined || value === '') return '';
    const { v, s } = typeof value === 'object' ? value : { v: value };
    const style = s ? ` s="${s}"` : '';
    return typeof v === 'number'
      ? `<c r="${ref}"${style}><v>${v}</v></c>`
      : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escape(v)}</t></is></c>`;
  };
  const worksheet = (rows) => `${XML}<worksheet xmlns="${MAIN}">`
    + `<cols><col min="1" max="${Math.max(1, rows[0]?.length ?? 1)}" width="14" customWidth="1"/></cols><sheetData>`
    + rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, columnName(c) + (r + 1))).join('')}</row>`).join('')
    + '</sheetData></worksheet>';
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="${DOC_REL}/${type}" Target="${target}"/>`;
  const part = (name, type) => `<Override PartName="${name}" ContentType="${TYPE}.${type}+xml"/>`;

  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + part('/xl/workbook.xml', 'sheet.main') + part('/xl/styles.xml', 'styles')
      + sheets.map((_, i) => part(`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('') + '</Types>'],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PKG_REL}">${rel('rId1', 'officeDocument', 'xl/workbook.xml')}</Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${MAIN}" xmlns:r="${DOC_REL}"><sheets>`
      + sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
      + '</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PKG_REL}">`
      + sheets.map((_, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('')
      + rel(`rId${sheets.length + 1}`, 'styles', 'styles.xml') + '</Relationships>'],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, worksheet(s.rows)]),
  ]);
}

// 戻り値: Map(シート名 → 行の配列)。セルは文字列か数値。
export async function readXlsx(buffer) {
  const read = await unzip(buffer);
  const xml = async (name) => {
    const text = await read(name);
    return text === null ? null : new DOMParser().parseFromString(text, 'application/xml');
  };
  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  // 日本語版Excelが付けるふりがな(rPh)は本文に含めない
  const textOf = (node) => all(node, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');

  const workbook = await xml('xl/workbook.xml');
  const rels = await xml('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new Error('Excelファイルとして読めません');
  const shared = await xml('xl/sharedStrings.xml');
  const strings = shared ? all(shared, 'si').map(textOf) : [];
  const targets = new Map(all(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));

  const sheets = new Map();
  for (const sheet of all(workbook, 'sheet')) {
    const target = targets.get(sheet.getAttributeNS(DOC_REL, 'id'));
    if (!target) continue;
    const doc = await xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!doc) continue;
    const rows = all(doc, 'row').map((row) => {
      const values = [];
      for (const c of all(row, 'c')) {
        const letters = /^[A-Z]+/.exec(c.getAttribute('r') ?? '')?.[0];
        const index = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : values.length;
        const type = c.getAttribute('t');
        const v = all(c, 'v')[0]?.textContent;
        if (type === 'inlineStr') values[index] = textOf(c);
        else if (v === undefined) continue;
        else if (type === 's') values[index] = strings[Number(v)] ?? '';
        else if (type === 'str' || type === 'e') values[index] = v;
        else values[index] = Number(v);
      }
      return values;
    });
    sheets.set(sheet.getAttribute('name'), rows);
  }
  return sheets;
}
