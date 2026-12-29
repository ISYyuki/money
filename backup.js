// アプリのデータと Excel のシートの対応
import { CATEGORIES, METHODS, JOBS, jobName, summarizeMonth, validateBackup } from './calc.js';
import { writeXlsx, readXlsx, STYLE } from './xlsx.js';

const ENTRY_HEAD = ['日付', '＋−', '金額', '分類', '方法', 'メモ', 'ID'];
const SHIFT_HEAD = ['日付', 'バイト番号', 'バイト名', '開始', '終了', '休憩(分)', '交通費', '賄い', '時給', '深夜以外(分)', '深夜(分)', '給料', 'ID'];
// 以前の版の書き出しにはない列
const OPTIONAL = ['方法', '賄い', 'バイト番号', 'バイト名'];
// 以前の版の「残高の基準」の名前
const OLD_OPENINGS = ['デビット'];
const openingLabel = (method) => `残高の基準(${method})`;
const DEPOSIT_HEAD = ['振り込まれた月', 'バイト番号', 'バイト名', '振込額', '入金先'];
const SIGN = { in: '＋', out: '−' };

// Excel の日付は 1899-12-30 からの日数、時刻は1日を1とした割合
const EPOCH = Date.UTC(1899, 11, 30);
const toSerial = (date) => ({ v: (Date.parse(`${date}T00:00:00Z`) - EPOCH) / 86400000, s: STYLE.date });
const toTime = (time) => {
  const [h, m] = time.split(':').map(Number);
  return { v: (h * 60 + m) / 1440, s: STYLE.time };
};
const money = (n) => ({ v: n, s: STYLE.number });
const header = (names) => names.map((v) => ({ v, s: STYLE.header }));

export function toWorkbook({ shifts, expenses, settings }) {
  const byDate = (list) => [...list].sort((a, b) => a.date.localeCompare(b.date));
  const deposits = settings.deposits ?? [];
  const months = [...new Set([...[...shifts, ...expenses].map((r) => r.date.slice(0, 7)), ...deposits.map((d) => d.month)])].sort();
  const monthly = months.map((month) => {
    const s = summarizeMonth(shifts, expenses, month, deposits);
    return [month, money(s.pay), money(s.transport), money(s.meal), money(s.payout),
      ...s.jobs.map((j) => money(j.payout)),
      money(s.deposited), money(s.income), money(s.spent), money(s.balance),
      ...s.byCategory.map((c) => money(c.spent)), ...s.byCategory.map((c) => money(c.income))];
  });

  return writeXlsx([
    {
      name: '収支',
      rows: [header(ENTRY_HEAD), ...byDate(expenses).map((r) =>
        [toSerial(r.date), SIGN[r.type], money(r.amount), r.category, r.method, r.memo, r.id])],
    },
    {
      name: 'シフト',
      rows: [header(SHIFT_HEAD), ...byDate(shifts).map((r) =>
        [toSerial(r.date), r.job ?? 1, jobName(settings, r.job ?? 1), toTime(r.start), toTime(r.end), r.breakMin, money(r.transport), money(r.meal ?? 0),
          money(r.wage), r.dayMin, r.nightMin, money(r.pay), r.id])],
    },
    {
      name: '振込',
      rows: [header(DEPOSIT_HEAD), ...(settings.deposits ?? []).map((d) =>
        [d.month, d.job, jobName(settings, d.job), money(d.amount), d.method])],
    },
    {
      name: '月別',
      rows: [header(['勤務月', '給料', '交通費', '賄い', '翌月15日の振込予定', ...JOBS.map((j) => `振込(${jobName(settings, j)})`), '振り込まれた給料', 'その他の収入', '支出', '差し引き',
        ...CATEGORIES.map((c) => `−${c}`), ...CATEGORIES.map((c) => `＋${c}`)]), ...monthly],
    },
    {
      name: '設定',
      rows: [header(['項目', '値']), ['バイト1の名前', settings.jobName1], ['バイト1の時給', settings.wage],
        ['バイト2の名前', settings.jobName2], ['バイト2の時給', settings.wage2], ['年収の上限', settings.limit],
        ['交通費を年間合計に含める', settings.includeTransport ? 'する' : 'しない'],
        ...METHODS.map((m) => [openingLabel(m), settings.openings?.[m] ?? null])],
    },
  ]);
}

// Excel で手入力すると書き方が変わることがあるので、よくある形は受け付ける
function fromDate(value) {
  if (typeof value === 'number') return new Date(EPOCH + Math.floor(value) * 86400000).toISOString().slice(0, 10);
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(String(value ?? '').trim());
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}
function fromTime(value) {
  if (typeof value === 'number') {
    const min = Math.round((value % 1) * 1440) % 1440;
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  }
  return String(value ?? '').trim().padStart(5, '0');
}
// Excel で「2026-12」と手入力すると日付に変わることがある
const fromMonth = (value) => (typeof value === 'number' ? fromDate(value) : String(value ?? '').trim()).slice(0, 7);
const fromSign = (value) => {
  const text = String(value ?? '').trim();
  if (['＋', '+'].includes(text)) return 'in';
  if (['−', '-', 'ー', '－', ''].includes(text)) return 'out';
  return text;
};

// 見出しの名前で列を探すので、列を並べ替えても読める
function table(sheets, name, head) {
  const rows = sheets.get(name);
  const columns = head.map((h) => rows?.[0]?.indexOf(h) ?? -1);
  if (columns.some((c, i) => c === -1 && !OPTIONAL.includes(head[i]))) throw new Error('このアプリの書き出しファイルではありません');
  return rows.slice(1)
    .filter((row) => row.some((v) => v !== undefined && v !== ''))
    .map((row) => Object.fromEntries(head.map((h, i) => [h, row[columns[i]]])));
}

export async function fromWorkbook(buffer) {
  const sheets = await readXlsx(buffer);
  // Excel で行を足した場合は ID が空なので補う
  const id = (value, prefix, i) => (value ? String(value) : `${Date.now()}-${prefix}${i}`);
  const expenses = table(sheets, '収支', ENTRY_HEAD).map((r, i) => ({
    id: id(r.ID, 'e', i),
    date: fromDate(r['日付']),
    type: fromSign(r['＋−']),
    amount: r['金額'],
    category: String(r['分類'] ?? '').trim(),
    method: String(r['方法'] ?? '').trim(),
    memo: r['メモ'] ?? '',
  }));
  const shifts = table(sheets, 'シフト', SHIFT_HEAD).map((r, i) => ({
    id: id(r.ID, 's', i),
    date: fromDate(r['日付']),
    job: r['バイト番号'],
    start: fromTime(r['開始']),
    end: fromTime(r['終了']),
    breakMin: r['休憩(分)'],
    transport: r['交通費'],
    meal: r['賄い'],
    wage: r['時給'],
    dayMin: r['深夜以外(分)'],
    nightMin: r['深夜(分)'],
    pay: r['給料'],
  }));
  const settings = Object.fromEntries(table(sheets, '設定', ['項目', '値']).map((r) => [r['項目'], r['値']]));
  // 以前の版の書き出しには「振込」シートがない
  const deposits = sheets.has('振込') ? table(sheets, '振込', DEPOSIT_HEAD).map((r) => ({
    month: fromMonth(r['振り込まれた月']),
    job: r['バイト番号'],
    amount: r['振込額'],
    method: String(r['入金先'] ?? '').trim(),
  })) : [];
  return validateBackup({    shifts,
    expenses,
    settings: {
      deposits,
      jobName1: settings['バイト1の名前'],
      wage: settings['バイト1の時給'] ?? settings['時給'],
      jobName2: settings['バイト2の名前'],
      wage2: settings['バイト2の時給'],
      limit: settings['年収の上限'],
      includeTransport: settings['交通費を年間合計に含める'] === 'する',
      openings: Object.fromEntries([...METHODS, ...OLD_OPENINGS].map((m) => [m, settings[openingLabel(m)]])),
    },
  });
}
