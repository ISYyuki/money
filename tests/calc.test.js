import {
  splitMinutes, calcPay, makeShift, makeEntry, todayJST, summarizeMonth, summarizeYear, shiftMonth, parseBackup, mealPrice, payout, payday, balances, normalizeTime, upgradeSettings,setDeposit, matchesFilter, depositAsRecord,
} from '../calc.js';
import { toWorkbook, fromWorkbook } from '../backup.js';
import { chartData, percentages } from '../chart.js';

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, message: e.message });
  }
}
function equal(actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`期待 ${b} / 実際 ${a}`);
}
function throws(fn) {
  try { fn(); } catch { return; }
  throw new Error('エラーになるはずが、ならなかった');
}

const pay = (start, end, breakMin = 0, wage = 1200) =>
  makeShift({ date: '2026-12-01', start, end, breakMin, transport: 0 }, wage).pay;

test('例: 時給1200円 18:00〜23:00 休憩なし → 6300円', () => equal(pay('18:00', '23:00'), 6300));
test('数字だけで打った時刻を読み取る', () => equal(
  ['1800', '930', '18', '5', '0030', '18:00', '１８３０', '2460', '2500', 'abc'].map(normalizeTime),
  ['18:00', '09:30', '18:00', '05:00', '00:30', '18:00', '18:30', '2460', '2500', 'abc']));
test('深夜を含まない勤務', () => equal(pay('09:00', '17:00', 60), 8400));
test('ちょうど22:00終了は割増なし', () => equal(pay('18:00', '22:00'), 4800));
test('日をまたぐ 22:00〜翌5:00 は全部深夜', () => equal(pay('22:00', '05:00'), 10500));
test('日をまたぐ 20:00〜翌6:00(深夜7時間+その他3時間)', () => equal(pay('20:00', '06:00'), 14100));
test('早朝 4:00〜9:00(深夜1時間)', () => equal(pay('04:00', '09:00'), 6300));
test('23:00〜翌23:00未満の長い勤務は2回目の深夜も数える', () =>
  equal(splitMinutes('23:00', '22:30', 0), { dayMin: 17 * 60, nightMin: 6 * 60 + 30 }));
test('休憩は深夜以外から引く', () => equal(splitMinutes('18:00', '00:00', 60), { dayMin: 180, nightMin: 120 }));
test('深夜以外が足りない休憩は、残りを深夜から引く', () =>
  equal(splitMinutes('21:30', '05:00', 60), { dayMin: 0, nightMin: 390 }));
test('1円未満は四捨五入', () => equal(calcPay(1001, 0, 1), 21));
test('開始と終了が同じ → エラー', () => throws(() => splitMinutes('10:00', '10:00', 0)));
test('休憩が勤務時間以上 → エラー', () => throws(() => splitMinutes('10:00', '11:00', 60)));
test('時給が未設定 → エラー', () => throws(() => pay('10:00', '11:00', 0, null)));
test('存在しない日付 → エラー', () =>
  throws(() => makeEntry({ date: '2026-02-30', type: 'out', amount: 100, category: 'ご飯' })));
test('日本時間の日付は、UTCの15時で次の日になる', () => equal(
  [todayJST(new Date('2026-12-31T14:59:59Z')), todayJST(new Date('2026-12-31T15:00:00Z'))],
  ['2026-12-31', '2027-01-01']));

const shifts = [
  { id: 'a', ...makeShift({ date: '2026-12-01', start: '18:00', end: '23:00', breakMin: 0, transport: 400 }, 1200) },
  { id: 'b', ...makeShift({ date: '2027-01-05', start: '10:00', end: '12:00', breakMin: 0, transport: 400 }, 1300) },
];
const expenses = [
  { id: 'c', date: '2026-12-02', type: 'out', amount: 800, category: 'ご飯', method: '現金', memo: '' },
  { id: 'd', date: '2026-12-03', type: 'out', amount: 1500, category: '彼女', method: '三井住友', memo: '=映画 <2人> & "パンフ"' },
  { id: 'e', date: '2026-12-04', type: 'in', amount: 500, category: 'ポイント', method: 'IC', memo: '' },
];

test('賄いは定価×0.3(1円未満は四捨五入)', () =>
  equal([mealPrice(900), mealPrice(785), mealPrice(1000)], [270, 236, 300]));
const mealShift = makeShift({ date: '2026-12-10', start: '18:00', end: '23:00', breakMin: 0, transport: 400, meal: 270 }, 1200);
test('振込予定 = 給料 + 交通費 − 賄い', () => equal(payout(mealShift), 6430));
test('賄いは振込予定から引き、年の給料の合計からは引かない', () => {
  const m = summarizeMonth([mealShift], [], '2026-12');
  equal([m.meal, m.payout, m.balance], [270, 6430, 0]);
  equal(summarizeYear([mealShift], '2027', { includeTransport: false, limit: null }).total, 6300);
});
test('支払日は翌月15日(12月の勤務は翌年)', () => equal([payday('2026-11'), payday('2026-12')], ['2026-12-15', '2027-01-15']));
test('支払い方法ごとの残高と合計', () => {
  const { list, total } = balances(expenses, { '現金': 10000 });
  equal(list.map((x) => [x.method, x.amount]),
    [['コード決済', 0], ['現金', 9200], ['ゆうちょ', 0], ['三井住友', -1500], ['IC', 500]]);
  equal(total, 8200);
});
test('時給が違っても過去の記録の金額は変わらない', () => equal(shifts.map((s) => s.pay), [6300, 2600]));
test('月の集計(差し引き = その月の振込額 + 収入 − 支出)', () => {
  const paid = [{ month: '2026-12', job: 1, amount: 7000, method: 'ゆうちょ' }, { month: '2027-01', job: 1, amount: 999, method: '' }];
  const m = summarizeMonth(shifts, expenses, '2026-12', paid);
  equal([m.pay, m.transport, m.deposited, m.income, m.spent, m.balance], [6300, 400, 7000, 500, 2300, 5200]);
  equal(m.byCategory.map((c) => [c.name, c.spent, c.income]), [
    ['ご飯', 800, 0], ['遊び', 0, 0], ['交通費', 0, 0], ['彼女', 1500, 0], ['固定費', 0, 0], ['ポイント', 0, 500], ['私用', 0, 0],
    ['賄い', 0, 0],
  ]);
});
test('以前の版の支出は、−と新しい分類に読み替える', () => {
  const old = { app: 'baito-note', version: 1, shifts: [], expenses: [{ id: 'x', date: '2026-12-01', amount: 100, category: '食費', memo: '' }] };
  const [r] = parseBackup(JSON.stringify(old)).expenses;
  equal([r.type, r.category], ['out', 'ご飯']);
});
test('年の合計と残り(交通費を含めない)', () =>
  equal(summarizeYear(shifts, '2027', { includeTransport: false, limit: 10000 }), { total: 8900, remaining: 1100 }));
test('年の合計と残り(交通費を含める・超過)', () =>
  equal(summarizeYear(shifts, '2027', { includeTransport: true, limit: 9000 }), { total: 9700, remaining: -700 }));
test('上限が空欄なら残りはなし', () =>
  equal(summarizeYear(shifts, '2027', { includeTransport: false, limit: null }), { total: 8900, remaining: null }));
test('支払日の年で数える(12月勤務は翌年、11月勤務はその年)', () => {
  const at = (date) => ({ ...shifts[0], date });
  const list = [at('2025-12-31'), at('2026-11-30'), at('2026-12-01')];
  const total = (year) => summarizeYear(list, year, { includeTransport: false, limit: null }).total;
  equal([total('2025'), total('2026'), total('2027')], [0, 12600, 6300]);
});
test('月の移動は年をまたげる', () => equal([shiftMonth('2026-12', 1), shiftMonth('2027-01', -1)], ['2027-01', '2026-12']));

test('2つのバイトは時給を分けて計算し、月の合計は2つを足す', () => {
  const at = (id, job, wage) => ({ id, ...makeShift({ date: '2026-12-01', job, start: '18:00', end: '23:00', breakMin: 0, transport: 0 }, wage) });
  const m = summarizeMonth([at('p', 1, 1200), at('q', 2, 1100)], [], '2026-12');
  equal(m.jobs.map((j) => [j.job, j.count, j.payout]), [[1, 1, 6300], [2, 1, 5775]]);
  equal(m.payout, 12075);
});
test('以前の版の支払い方法と残高の基準を読み替える', () => {
  const old = { app: 'baito-note', version: 1, shifts: [], settings: { wage: 1200, openings: { 'デビット': 5000, 'クレジット': -3000 } },
    expenses: [{ id: 'x', date: '2026-12-01', type: 'out', amount: 100, category: 'ご飯', method: 'クレジット', memo: '' }] };
  const data = parseBackup(JSON.stringify(old));
  equal([data.expenses[0].method, data.settings.openings, data.settings.wage2], ['三井住友', { 'ゆうちょ': 5000 }, null]);
});

test('実際の振込は入金先の残高に足し、同じ月とバイトは置き換える', () => {
  let list = setDeposit([], { month: '2027-01', job: 1, amount: 5000, method: 'ゆうちょ' });
  list = setDeposit(list, { month: '2027-01', job: 1, amount: 6000, method: 'ゆうちょ' });
  list = setDeposit(list, { month: '2027-01', job: 2, amount: 100, method: '' });
  equal([list.length, balances([], {}, list).total], [2, 6000]);
  equal(setDeposit(list, { month: '2027-01', job: 1, amount: null }).length, 1);
});
test('記録の絞り込み(＋−・支払方法・分類、給料の振込も対象)', () => {
  const ids = (f) => expenses.filter((x) => matchesFilter(x, f)).map((x) => x.id);
  equal([ids({}), ids({ method: '現金' }), ids({ type: 'in', category: 'ポイント' }), ids({ type: 'out', method: 'IC' })],
    [['c', 'd', 'e'], ['c'], ['e'], []]);
  const paid = depositAsRecord({ month: '2026-12', job: 1, amount: 1, method: 'ゆうちょ' });
  equal([matchesFilter(paid, { category: '給料', type: 'in' }), matchesFilter(paid, { type: 'out' })], [true, false]);
});
const settings = upgradeSettings({ jobName1: 'カフェ', wage: 1500, jobName2: '塾', wage2: 1800, includeTransport: true, openings: { '現金': 10000, '三井住友': 3000 }, deposits: [{ month: '2027-01', job: 2, amount: 2600, method: 'ゆうちょ' }] });
const backup = { app: 'baito-note', version: 1, settings, shifts: [shifts[0], { ...shifts[1], job: 2 }], expenses };
test('書き出し→読み込みで内容が変わらない', () => {
  const restored = parseBackup(JSON.stringify(backup));
  equal(restored, { shifts: backup.shifts, expenses, settings });
});
test('別のJSONや壊れた記録は読み込まない', () => {
  throws(() => parseBackup('{'));
  throws(() => parseBackup('{"shifts":[]}'));
  throws(() => parseBackup(JSON.stringify({ ...backup, expenses: [{ ...expenses[0], amount: -1 }] })));
  throws(() => parseBackup(JSON.stringify({ ...backup, shifts: [shifts[0], shifts[0]] })));
});

await test('円グラフの＋と−の合計は、まとめの金額と一致する', () => {
  const summary = summarizeMonth([mealShift], expenses, '2026-12', [{ month: '2026-12', job: 1, amount: 7000, method: '' }]);
  const data = chartData(summary, balances(expenses).list);
  const total = (list) => list.reduce((a, x) => a + x.value, 0);
  equal([total(data.plus), total(data.minus)],
    [summary.deposited + summary.income, summary.spent]);
  equal(data.plus.map((x) => x.name), ['給料', 'ポイント']);
  equal(data.minus.map((x) => x.name), ['ご飯', '彼女']);
  equal(expenses.filter((x) => matchesFilter(x, data.minus[0].filter)).map((x) => x.id), ['c']);
});
await test('残高のグラフはプラスの方法だけを円にする', () =>
  equal(chartData(summarizeMonth([], [], '2026-12'), balances(expenses, { '現金': 10000 }).list).money
    .map((x) => [x.name, x.value]), [['現金', 9200], ['IC', 500]]));
await test('割合の合計はちょうど100', () => {
  equal(percentages([1, 1, 1]), [34, 33, 33]);
  equal(percentages([]), []);
  equal(percentages([5]), [100]);
});
await test('Excelに書き出して読み込むと内容が変わらない', async () => {
  const restored = await fromWorkbook(toWorkbook(backup).buffer);
  equal(restored, { shifts: backup.shifts, expenses, settings });
});
await test('記録がなくてもExcelを往復できる', async () => {
  const empty = { shifts: [], expenses: [], settings: upgradeSettings() };
  equal(await fromWorkbook(toWorkbook(empty).buffer), empty);
});
await test('Excelではないファイルは読み込まない', async () => {
  let failedToRead = false;
  try { await fromWorkbook(new TextEncoder().encode('これはExcelではありません').buffer); } catch { failedToRead = true; }
  equal(failedToRead, true);
});

const failed = results.filter((r) => !r.ok);
document.getElementById('summary').textContent =
  failed.length === 0 ? `すべて成功 (${results.length}件)` : `失敗 ${failed.length}件 / ${results.length}件`;
document.getElementById('results').replaceChildren(...results.map((r) => {
  const li = document.createElement('li');
  li.textContent = `${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : ' — ' + r.message}`;
  return li;
}));
