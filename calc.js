// 給料と集計の計算。画面やデータベースには依存しない。

export const METHODS = ['コード決済', '現金', 'ゆうちょ', '三井住友', 'IC'];
// 以前の版の方法名(ゆうちょ・三井住友はどちらもデビット払い)
const OLD_METHODS = { 'デビット': 'ゆうちょ', 'クレジット': '三井住友' };
export const JOBS = [1, 2];

// ボタンで選ぶ分類と、以前の版で収支として記録した「賄い」
export const BUTTON_CATEGORIES = ['ご飯', '遊び', '交通費', '彼女', '固定費', 'ポイント', '私用'];
export const MEAL = '賄い';
export const CATEGORIES = [...BUTTON_CATEGORIES, MEAL];

// 賄いは定価の3割。1円未満は四捨五入。
export const mealPrice = (price) => Math.round((price * 3) / 10);
// 以前の版の分類は、近いものに読み替える
const OLD_CATEGORIES = {
  '食費': 'ご飯', '交通': '交通費', '趣味・遊び': '遊び', '日用品': '私用', '勉強': '私用', 'その他': '私用',
};

// type は 'out'(−、出たお金)か 'in'(＋、入ったお金)。以前の版の記録はすべて 'out'。
export function upgradeEntry(record) {
  return {
    ...record,
    type: record.type ?? 'out',
    category: OLD_CATEGORIES[record.category] ?? record.category,
    method: OLD_METHODS[record.method] ?? record.method ?? '',
  };
}

// 日本時間の今日(端末のタイムゾーン設定には左右されない)
export function todayJST(now = new Date()) {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const DAY = 24 * 60;
// 深夜帯 22:00〜翌5:00 を、勤務開始日の 0:00 からの分で表したもの
const NIGHT_RANGES = [[0, 5 * 60], [22 * 60, DAY + 5 * 60], [DAY + 22 * 60, 2 * DAY]];

// 手で打った時刻を HH:MM にそろえる。1800・930・18・18:00・全角数字に対応。
// 時刻として読めなければ、そのまま返す(後の検査でエラーになる)。
export function normalizeTime(text) {
  const half = String(text).normalize('NFKC').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(half) ?? /^(\d{1,2}?)(\d{2})$/.exec(half) ?? /^(\d{1,2})()$/.exec(half);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return half;
  return `${m[1].padStart(2, '0')}:${(m[2] || '00').padStart(2, '0')}`;
}

export function parseTime(text) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (!m) throw new Error('時刻を入力してください');
  return Number(m[1]) * 60 + Number(m[2]);
}

// 勤務時間を「深夜以外」と「深夜」の分に分ける。終了が開始より前なら翌日扱い。
export function splitMinutes(start, end, breakMin) {
  const from = parseTime(start);
  let to = parseTime(end);
  if (to === from) throw new Error('開始と終了が同じです');
  if (to < from) to += DAY;

  const total = to - from;
  if (!Number.isInteger(breakMin) || breakMin < 0) throw new Error('休憩は0以上の整数(分)で入力してください');
  if (breakMin >= total) throw new Error('休憩が勤務時間以上になっています');

  const night = NIGHT_RANGES.reduce(
    (sum, [a, b]) => sum + Math.max(0, Math.min(to, b) - Math.max(from, a)), 0);
  const day = total - night;

  // 休憩は深夜以外から引き、足りない分だけ深夜から引く
  const fromDay = Math.min(breakMin, day);
  return { dayMin: day - fromDay, nightMin: night - (breakMin - fromDay) };
}

// 深夜分は時給の25%増し。1円未満は四捨五入(整数で計算して誤差を避ける)。
export function calcPay(wage, dayMin, nightMin) {
  if (!Number.isInteger(wage) || wage <= 0) throw new Error('時給を設定してください');
  return Math.round((wage * (dayMin * 4 + nightMin * 5)) / 240);
}

// 保存するシフト。時給と金額を記録に持たせ、後で時給を変えても変わらないようにする。
export function makeShift({ date, job = 1, start, end, breakMin, transport, meal = 0 }, wage) {
  if (!JOBS.includes(job)) throw new Error('バイトを選んでください');
  if (!isDate(date)) throw new Error('日付を入力してください');
  if (!isAmount(transport)) throw new Error('交通費は0以上の整数で入力してください');
  if (!isAmount(meal)) throw new Error('賄いは0以上の整数で入力してください');
  const { dayMin, nightMin } = splitMinutes(start, end, breakMin);
  return { date, job, start, end, breakMin, transport, meal, wage, dayMin, nightMin, pay: calcPay(wage, dayMin, nightMin) };
}

// 翌月15日の振込額: 給料に交通費を足し、賄いを引く
export const payout = (shift) => shift.pay + shift.transport - (shift.meal ?? 0);

// 支払日(勤務した月の翌月15日)
export const payday = (month) => `${shiftMonth(month, 1)}-15`;

// 支払い方法ごとの残高。基準額に、その方法の収支を足し引きする。
export function balances(expenses, openings = {}, deposits = []) {
  const list = METHODS.map((method) => {
    const net = sum(expenses.filter((x) => x.method === method), (x) => (x.type === 'in' ? x.amount : -x.amount))
      + sum(deposits.filter((x) => x.method === method), (x) => x.amount);
    return { method, net, amount: (openings[method] ?? 0) + net };
  });
  return { list, total: sum(list, (x) => x.amount) };
}

// 以前の版の記録には支払い方法がないので、空欄('')を許す
export function makeEntry({ date, type, amount, category, memo, method = '' }) {
  if (!isDate(date)) throw new Error('日付を入力してください');
  if (type !== 'in' && type !== 'out') throw new Error('＋か−を選んでください');
  if (!isAmount(amount) || amount === 0) throw new Error('金額は1円以上の整数で入力してください');
  if (!CATEGORIES.includes(category)) throw new Error('分類を選んでください');
  if (method !== '' && !METHODS.includes(method)) throw new Error('支払い方法を選んでください');
  return { date, type, amount, category, method, memo: String(memo ?? '').slice(0, 200) };
}

const sum = (list, f) => list.reduce((total, item) => total + f(item), 0);

export function summarizeMonth(shifts, expenses, month, deposits = []) {
  const s = shifts.filter((x) => x.date.startsWith(month + '-'));
  const e = expenses.filter((x) => x.date.startsWith(month + '-'));
  const pay = sum(s, (x) => x.pay);
  const transport = sum(s, (x) => x.transport);
  const out = e.filter((x) => x.type === 'out');
  const into = e.filter((x) => x.type === 'in');
  const spent = sum(out, (x) => x.amount);
  const income = sum(into, (x) => x.amount);
  const meal = sum(s, (x) => x.meal ?? 0);
  // その月に実際に振り込まれた給料(賄いと交通費は精算済みの金額)
  const deposited = sum(deposits.filter((d) => d.month === month), (d) => d.amount);
  const of = (list, name) => sum(list.filter((x) => x.category === name), (x) => x.amount);
  const byCategory = CATEGORIES.map((name) => ({ name, spent: of(out, name), income: of(into, name) }));
  return {
    pay,
    transport,
    meal,
    payout: sum(s, payout),
    income,
    spent,
    deposited,
    balance: deposited + income - spent,
    workedMin: sum(s, (x) => x.dayMin + x.nightMin),
    shiftCount: s.length,
    byCategory,
    jobs: JOBS.map((job) => {
      const list = s.filter((x) => (x.job ?? 1) === job);
      return { job, count: list.length, pay: sum(list, (x) => x.pay), payout: sum(list, payout) };
    }),
  };
}

export function summarizeYear(shifts, year, { includeTransport, limit }) {
  // 勤務日ではなく、支払日(翌月15日)の年で数える
  const list = shifts.filter((x) => payday(x.date.slice(0, 7)).startsWith(year + '-'));
  const total = sum(list, (x) => x.pay + (includeTransport ? x.transport : 0));
  return { total, remaining: limit == null ? null : limit - total };
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function isDate(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [y, m, d] = text.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function isAmount(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

// wage はバイト1の時給(以前の版の設定名をそのまま使う)
export const DEFAULT_SETTINGS = {
  jobName1: 'バイト1', wage: null, jobName2: 'バイト2', wage2: null, limit: null, includeTransport: false, openings: {},
  deposits: [],
};

// 実際の振込の記録。month は振り込まれた月、method は入金先('' は残高に入れない)。
export const isDeposit = (d) => /^\d{4}-(0[1-9]|1[0-2])$/.test(d?.month) && JOBS.includes(d.job)
  && isAmount(d.amount) && (d.method === '' || METHODS.includes(d.method));

// 同じ月・同じバイトの記録は、後のもので置き換える
// 記録の絞り込み。'' は指定なし。給料の振込は「＋」で分類が「給料」として扱う。
export const SALARY = '給料';
export const matchesFilter = (record, { type = '', method = '', category = '' }) =>
  (!type || record.type === type) && (!method || record.method === method) && (!category || record.category === category);
export const depositAsRecord = (d) => ({ ...d, type: 'in', category: SALARY });

export function setDeposit(deposits, { month, job, amount, method = '' }) {
  const rest = deposits.filter((d) => d.month !== month || d.job !== job);
  return amount === null ? rest : [...rest, { month, job, amount, method }]
    .sort((a, b) => a.month.localeCompare(b.month) || a.job - b.job);
}

export const jobName = (settings, job) => settings[`jobName${job}`];
export const jobWage = (settings, job) => (job === 2 ? settings.wage2 : settings.wage);

// 保存されている設定を今の形にそろえる。おかしな値は初期値にする。
export function upgradeSettings(s = {}) {
  const optional = (n) => (isAmount(n) && n > 0 ? n : null);
  const name = (value, job) => String(value ?? '').trim().slice(0, 12) || `バイト${job}`;
  // 残高の基準はマイナスもあり得る。クレジットは未払い額だったので引き継がない。
  const old = { ...s.openings };
  if (old['ゆうちょ'] === undefined) old['ゆうちょ'] = old['デビット'];
  const openings = Object.fromEntries(METHODS.filter((m) => Number.isSafeInteger(old[m])).map((m) => [m, old[m]]));
  return {
    jobName1: name(s.jobName1, 1), wage: optional(s.wage), jobName2: name(s.jobName2, 2), wage2: optional(s.wage2),
    limit: optional(s.limit), includeTransport: s.includeTransport === true, openings,
    deposits: (Array.isArray(s.deposits) ? s.deposits : []).filter(isDeposit).reduce(setDeposit, []),
  };
}

// 読み込んだJSONを検査する。1件でも壊れていれば全体を拒否する。
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('JSONとして読めないファイルです');
  }
  if (data?.app !== 'baito-note' || data.version !== 1) {
    throw new Error('このアプリの書き出しファイルではありません');
  }
  return validateBackup(data);
}

export function validateBackup(data) {
  if (!Array.isArray(data?.shifts) || !Array.isArray(data?.expenses)) {
    throw new Error('このアプリの書き出しファイルではありません');
  }
  const bad = () => new Error('ファイルの中に正しくない記録があります');
  const ids = new Set();
  const checkId = (id) => {
    if (typeof id !== 'string' || !id || ids.has(id)) throw bad();
    ids.add(id);
  };
  const shifts = data.shifts.map((r) => {
    checkId(r?.id);
    const meal = r.meal ?? 0;
    const job = r.job ?? 1;
    const numbers = [r.breakMin, r.transport, meal, r.wage, r.dayMin, r.nightMin, r.pay];
    if (!isDate(r.date) || !JOBS.includes(job) || !numbers.every(isAmount)) throw bad();
    try { parseTime(r.start); parseTime(r.end); } catch { throw bad(); }
    // 金額は再計算せず、書き出した値をそのまま使う
    const { id, date, start, end, breakMin, transport, wage, dayMin, nightMin, pay } = r;
    return { id, date, job, start, end, breakMin, transport, meal, wage, dayMin, nightMin, pay };
  });
  const expenses = data.expenses.map((r) => {
    checkId(r?.id);
    try { return { id: r.id, ...makeEntry(upgradeEntry(r)) }; } catch { throw bad(); }
  });
  if (!(data.settings?.deposits ?? []).every(isDeposit)) throw bad();
  return { shifts, expenses, settings: upgradeSettings(data.settings ?? {}) };
}
