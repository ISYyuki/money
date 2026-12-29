import {
  BUTTON_CATEGORIES, METHODS, normalizeTime, mealPrice, payout, payday, balances, DEFAULT_SETTINGS, makeShift, makeEntry, upgradeEntry, todayJST,
  summarizeMonth, summarizeYear, shiftMonth, parseBackup, JOBS, jobName, jobWage, upgradeSettings, setDeposit,
  SALARY, MEAL, matchesFilter, depositAsRecord,
} from './calc.js';
import * as db from './db.js';
import { toWorkbook, fromWorkbook } from './backup.js';
import { chartData, percentages, drawDonut } from './chart.js';

const $ = (id) => document.getElementById(id);
const shiftForm = $('shift-form');
const expenseForm = $('expense-form');
const settingsForm = $('settings-form');
const moneyForm = $('money-form');
const depositForm = $('deposit-form');
const TITLES = { home: 'まとめ', shift: 'シフト入力', expense: '収支入力', money: '残高', list: '記録', settings: '設定' };

let state = { shifts: [], expenses: [], settings: { ...DEFAULT_SETTINGS } };
let today = todayJST();
let month = today.slice(0, 7);
let view = 'home';
const NO_FILTER = { type: '', method: '', category: '' };
let filter = { ...NO_FILTER };

// グラフや金額を押したら、その月の該当する記録を開く
function openRecords(condition) {
  filter = { ...NO_FILTER, ...condition };
  show('list');
}

// 日本時間で日付が変わったら、入力欄を今日にする。アプリを開いたままでも反映する。
function refreshDate() {
  const now = todayJST();
  if (now === today) return;
  if (month === today.slice(0, 7)) month = now.slice(0, 7);
  today = now;
  shiftForm.elements.date.value = now;
  expenseForm.elements.date.value = now;
  render();
}

const yen = (n) => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ja-JP')}円`;
const hours = (min) => `${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ''}`;
const dayLabel = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${m}/${d}(${'日月火水木金土'[new Date(y, m - 1, d).getDay()]})`;
};
// 空欄は empty、数値でない入力は NaN にして、後の検査ではじく
const number = (input, empty) => (input.validity.badInput ? NaN : input.value === '' ? empty : Number(input.value));

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3000);
}

function confirmDialog(message, okLabel) {
  const dialog = $('confirm');
  $('confirm-message').textContent = message;
  $('confirm-ok').textContent = okLabel;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

async function reload() {
  const data = await db.loadAll();
  state = {
    shifts: data.shifts,
    expenses: data.expenses.map(upgradeEntry),
    settings: upgradeSettings(data.settings),
  };
}

function show(name) {
  view = name;
  for (const key of Object.keys(TITLES)) $(`view-${key}`).hidden = key !== name;
  for (const button of document.querySelectorAll('nav button')) {
    if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('title').textContent = TITLES[name];
  $('month-bar').hidden = name !== 'home' && name !== 'list';
  render();
  window.scrollTo(0, 0);
}

function render() {
  const [y, m] = month.split('-').map(Number);
  $('month-label').textContent = `${y}年${m}月`;
  if (view === 'home') renderHome();
  if (view === 'list') renderList();
  if (view === 'money') renderMoney();
  if (view === 'shift') renderPreview();
}

function renderChart(summary) {
  const kind = document.querySelector('[name="chart"]:checked').value;
  const money = balances(state.expenses, state.settings.openings, state.settings.deposits);
  const slices = chartData(summary, money.list)[kind];
  const percent = percentages(slices.map((s) => s.value));
  const sum = slices.reduce((a, s) => a + s.value, 0);
  const heading = { plus: '今月の＋', minus: '今月の−', money: '今の合計' }[kind];
  // 持っているお金は、マイナスの分も引いた合計を中央に出す
  const center = kind === 'money' ? money.total : sum;
  $('donut-label').textContent = heading;
  $('donut-value').textContent = yen(center);
  drawDonut($('donut'), slices, (s) => openRecords(s.filter));

  $('legend').replaceChildren(...slices.map((s, i) => {
    const button = element('button', { type: 'button' },
      element('i', { className: `s${s.slot}` }),
      element('span', { textContent: s.name }),
      element('span', { className: 'share', textContent: `${percent[i]}%` }),
      element('strong', { textContent: yen(s.value) }));
    button.addEventListener('click', () => openRecords(s.filter));
    return element('li', {}, button);
  }));
  const minus = money.list.filter((b) => b.amount < 0).map((b) => `${b.method} ${yen(b.amount)}`);
  let note = slices.length ? '' : 'まだ記録がありません。';
  if (kind === 'money') {
    note = (minus.length ? `${minus.join('、')} は円に含めず、中央の合計から引いています。` : note)
      + '月の切り替えに関係なく、今の残高です。';
  }
  $('chart-note').textContent = note + (slices.length ? ' 項目を押すと、この月の記録を表示します。' : '');
}

$('chart-tabs').addEventListener('change', () => render());

function renderHome() {
  const s = summarizeMonth(state.shifts, state.expenses, month, state.settings.deposits);
  $('sum-balance').textContent = yen(s.balance);
  $('sum-balance').classList.toggle('negative', s.balance < 0);
  $('sum-pay').textContent = yen(s.pay);
  $('sum-transport').textContent = yen(s.transport);
  $('sum-meal').textContent = yen(s.meal);
  const payMonth = Number(payday(month).slice(5, 7));
  $('payday-label').textContent = `${payMonth}月15日の振込予定`;
  $('sum-payout').textContent = yen(s.payout);
  $('sum-worked').textContent = `勤務 ${s.shiftCount}回・${hours(s.workedMin)}`;
  $('sum-plus').textContent = yen(s.deposited + s.income);
  $('sum-minus').textContent = yen(s.spent);
  renderChart(s);
  $('job-list').replaceChildren(...s.jobs.flatMap((j) => {
    const rows = [element('div', {},
      element('dt', { textContent: `${jobName(state.settings, j.job)}(${j.count}回)` }),
      element('dd', { textContent: yen(j.payout) }))];
    const actual = findDeposit(payday(month).slice(0, 7), j.job);
    if (actual) {
      rows.push(element('div', {},
        element('dt', { textContent: `　実際の振込(差 ${signedDiff(actual.amount - j.payout)})` }),
        element('dd', { textContent: yen(actual.amount) })));
    }
    return rows;
  }));
  const year = month.slice(0, 4);
  const { limit, includeTransport } = state.settings;
  const { total, remaining } = summarizeYear(state.shifts, year, state.settings);
  $('year-title').textContent = `${year}年に支払われる給料の合計`;
  $('year-total').textContent = yen(total);
  const line = $('year-remaining');
  line.classList.toggle('negative', remaining !== null && remaining < 0);
  line.textContent = remaining === null ? '年収の上限は未設定です'
    : remaining >= 0 ? `上限 ${yen(limit)} まで あと ${yen(remaining)}`
      : `上限 ${yen(limit)} を ${yen(-remaining)} 超えています`;
  $('year-progress').hidden = limit === null;
  $('year-progress').value = limit ? Math.min(total / limit, 1) : 0;
  $('year-note').textContent =
    `交通費を${includeTransport ? '含む' : '含まない'}金額。支払日(翌月15日)の年で集計しています。${Number(year) - 1}年12月〜${year}年11月の勤務分です。`
    + (month.endsWith('-12') ? `${year}年12月の勤務分は、${Number(year) + 1}年に数えます。` : '');
}

function renderMoney() {
  renderDeposit();
  const { list, total } = balances(state.expenses, state.settings.openings, state.settings.deposits);
  $('money-total').textContent = yen(total);
  $('money-total').classList.toggle('negative', total < 0);
  $('money-list').replaceChildren(...list.map(({ method, amount }) => element('div', {},
    element('dt', { textContent: method }),
    element('dd', { textContent: yen(amount), className: amount < 0 ? 'negative' : '' }))));
}

moneyForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  $('money-error').textContent = '';
  const openings = { ...state.settings.openings };
  let changed = 0;
  for (const { method, net } of balances(state.expenses, {}, state.settings.deposits).list) {
    const value = number(moneyForm.elements[method], null);
    if (value === null) continue;
    if (!Number.isSafeInteger(value) || value < 0) {
      $('money-error').textContent = '金額は0以上の整数で入力してください';
      return;
    }
    // 基準額 = 今の実際の金額 − これまでの収支。このあと記録した分だけ増減する。
    openings[method] = value - net;
    changed++;
  }
  if (!changed) {
    $('money-error').textContent = '更新する欄に金額を入力してください';
    return;
  }
  try {
    await db.saveSettings({ ...state.settings, openings });
    await reload();
    moneyForm.reset();
    render();
    toast('残高を更新しました');
  } catch {
    toast('保存できませんでした');
  }
});

const findDeposit = (payMonth, job) => state.settings.deposits.find((d) => d.month === payMonth && d.job === job);
const signedDiff = (n) => (n > 0 ? `＋${yen(n)}` : yen(n));
const depositKey = () => [depositForm.elements.month.value, Number(depositForm.elements.job.value)];

// 振り込まれた月の前の月に働いた分が、見込み額になる
function renderDepositPreview() {
  const [payMonth, job] = depositKey();
  const preview = $('deposit-preview');
  if (!payMonth) {
    preview.textContent = '';
    return;
  }
  const worked = shiftMonth(payMonth, -1);
  const expected = summarizeMonth(state.shifts, [], worked).jobs.find((j) => j.job === job).payout;
  const value = number(depositForm.elements.amount, null);
  preview.textContent = `見込み ${yen(expected)}(${Number(worked.slice(5))}月の勤務分)`
    + (Number.isSafeInteger(value) ? `・差 ${signedDiff(value - expected)}` : '');
}

// 選んだ月とバイトの記録があれば、欄に表示する
function renderDeposit() {
  const f = depositForm.elements;
  for (const job of JOBS) $(`deposit-job-${job}`).textContent = jobName(state.settings, job);
  const saved = findDeposit(...depositKey());
  f.amount.value = saved ? saved.amount : '';
  if (saved) f.method.value = saved.method;
  $('deposit-delete').hidden = !saved;
  $('deposit-error').textContent = '';
  renderDepositPreview();
}

async function saveDeposit(amount, message) {
  const [payMonth, job] = depositKey();
  const deposits = setDeposit(state.settings.deposits, { month: payMonth, job, amount, method: depositForm.elements.method.value });
  try {
    await db.saveSettings({ ...state.settings, deposits });
    await reload();
    render();
    toast(message);
  } catch {
    toast('保存できませんでした');
  }
}

depositForm.addEventListener('input', (event) => {
  if (event.target.name === 'month' || event.target.name === 'job') renderDeposit();
  else renderDepositPreview();
});
depositForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const amount = number(depositForm.elements.amount, null);
  if (!depositForm.elements.month.value || !Number.isSafeInteger(amount) || amount < 0) {
    $('deposit-error').textContent = '振り込まれた月と、0以上の整数の振込額を入力してください';
    return;
  }
  await saveDeposit(amount, '振込額を保存しました');
});
$('deposit-delete').addEventListener('click', async () => {
  if (await confirmDialog('この振込の記録を削除しますか?\n残高に入れていた金額も戻ります。', '削除')) {
    await saveDeposit(null, '削除しました');
  }
});

function renderList() {
  const inMonth = (list) => list
    .filter((r) => r.date.startsWith(month + '-'))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.start ?? '').localeCompare(a.start ?? ''));

  const row = (remove, label, amount, sub, description, tone = '') => {
    const button = element('button', { type: 'button', className: 'danger', textContent: '削除' });
    button.setAttribute('aria-label', `${description} を削除`);
    button.addEventListener('click', async () => {
      if (!(await confirmDialog(`この記録を削除しますか?\n${description}`, '削除'))) return;
      try {
        await remove();
        await reload();
        render();
        toast('削除しました');
      } catch {
        toast('削除できませんでした');
      }
    });
    return element('li', {},
      element('div', { className: 'info' },
        element('div', { className: 'line' },
          element('span', { textContent: label }),
          element('strong', { textContent: amount, className: tone })),
        element('span', { className: 'sub', textContent: sub })),
      button);
  };
  const empty = () => element('li', { className: 'empty', textContent: '記録はありません' });

  const filtering = Object.values(filter).some(Boolean);
  const shifts = inMonth(state.shifts).map((r) => row(() => db.remove('shifts', r.id), dayLabel(r.date),
    yen(payout(r)),
    `${jobName(state.settings, r.job ?? 1)}・${r.start}〜${r.end}・休憩${r.breakMin}分・時給${yen(r.wage)}・給料${yen(r.pay)}・交通費＋${yen(r.transport)}・賄い−${yen(r.meal ?? 0)}`,
    `${dayLabel(r.date)} ${jobName(state.settings, r.job ?? 1)} ${r.start}〜${r.end} のシフト`));
  const signed = (r) => `${r.type === 'in' ? '＋' : '−'}${yen(r.amount)}`;
  const entries = inMonth(state.expenses).filter((r) => matchesFilter(r, filter));
  const expenses = entries.map((r) => row(() => db.remove('expenses', r.id), dayLabel(r.date),
    signed(r),
    [r.category, r.method, r.memo].filter(Boolean).join('・'),
    `${dayLabel(r.date)} ${r.category} ${signed(r)}`,
    r.type === 'in' ? 'plus' : ''));

  const deposits = state.settings.deposits.filter((d) => d.month === month && matchesFilter(depositAsRecord(d), filter));
  const salary = deposits.map((d) => {
    const title = `${jobName(state.settings, d.job)}の給料 ＋${yen(d.amount)}`;
    return row(
      () => db.saveSettings({ ...state.settings, deposits: setDeposit(state.settings.deposits, { ...d, amount: null }) }),
      `${Number(d.month.slice(5))}月の振込`, `＋${yen(d.amount)}`,
      [jobName(state.settings, d.job), d.method || '残高に入れない'].join('・'), title, 'plus');
  });

  const f = $('filter-form').elements;
  for (const key of Object.keys(NO_FILTER)) f[key].value = filter[key];
  const total = (type) => [...entries, ...deposits.map(depositAsRecord)]
    .filter((r) => r.type === type).reduce((a, r) => a + r.amount, 0);
  $('filter-result').textContent = `${entries.length + deposits.length}件・＋${yen(total('in'))}・−${yen(total('out'))}`;
  $('filter-clear').hidden = !filtering;

  // シフトは収支ではないので、絞り込み中は隠す
  $('shift-title').hidden = $('shift-list').hidden = filtering;
  $('salary-title').hidden = $('salary-list').hidden = !salary.length;
  $('shift-list').replaceChildren(...(shifts.length ? shifts : [empty()]));
  $('salary-list').replaceChildren(...salary);
  $('expense-list').replaceChildren(...(expenses.length ? expenses : [empty()]));
}

$('filter-form').addEventListener('change', (event) => {
  filter = { ...filter, [event.target.name]: event.target.value };
  render();
});
$('filter-clear').addEventListener('click', () => {
  filter = { ...NO_FILTER };
  render();
});

// 賄いは「定価」と「そのままの金額」のどちらか一方を使う。空欄は0。
function mealAmount() {
  const f = shiftForm.elements;
  const price = number(f.mealPrice, null);
  if (price === null) return number(f.meal, 0);
  return Number.isSafeInteger(price) && price >= 0 ? mealPrice(price) : NaN;
}

const selectedJob = () => Number(shiftForm.elements.job.value);

// そのバイトで直近に保存したシフトの時刻などを初期値にする
function prefillShift(job) {
  const last = state.shifts.filter((s) => (s.job ?? 1) === job).sort((a, b) => a.id.localeCompare(b.id)).at(-1);
  for (const key of ['start', 'end', 'breakMin', 'transport']) shiftForm.elements[key].value = last ? last[key] : '';
}

function readShift() {
  const f = shiftForm.elements;
  return makeShift({
    date: f.date.value,
    job: selectedJob(),
    start: normalizeTime(f.start.value),
    end: normalizeTime(f.end.value),
    breakMin: number(f.breakMin, 0),
    transport: number(f.transport, 0),
    meal: mealAmount(),
  }, jobWage(state.settings, selectedJob()));
}

function renderPreview() {
  for (const job of JOBS) {
    const wage = jobWage(state.settings, job);
    $(`job-name-${job}`).textContent = jobName(state.settings, job);
    $(`job-wage-${job}`).textContent = wage === null ? '時給未設定' : `時給${yen(wage)}`;
  }
  const noWage = jobWage(state.settings, selectedJob()) === null;
  $('no-wage').textContent = `先に「設定」で${jobName(state.settings, selectedJob())}の時給を入力してください。`;
  $('no-wage').hidden = !noWage;  shiftForm.querySelector('[type="submit"]').disabled = noWage;
  const preview = $('shift-preview');
  preview.classList.remove('error');
  const f = shiftForm.elements;
  if (noWage || !f.start.value || !f.end.value) {
    preview.textContent = '';
    return;
  }
  try {
    const s = readShift();
    preview.textContent = `振込予定 ${yen(payout(s))}(給料${yen(s.pay)} ＋ 交通費${yen(s.transport)} − 賄い${yen(s.meal)})・${hours(s.dayMin + s.nightMin)}・うち深夜 ${hours(s.nightMin)}`;
  } catch (e) {
    preview.textContent = e.message;
    preview.classList.add('error');
  }
}

async function save(store, record) {
  await db.put(store, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, ...record });
  await reload();
  month = record.date.slice(0, 7);
  // 端末の空き容量が減っても消されにくくする(対応していない端末では何もしない)
  navigator.storage?.persist?.();
}

shiftForm.addEventListener('input', (event) => {
  const f = shiftForm.elements;
  // 賄いは片方に入力したら、もう片方を空にする
  if (event.target === f.mealPrice) f.meal.value = '';
  if (event.target === f.meal) f.mealPrice.value = '';
  if (event.target.name === 'job') prefillShift(selectedJob());
  renderPreview();
});
// 欄を離れたら、打った数字を 18:00 の形にして見せる
shiftForm.addEventListener('focusout', (event) => {
  const { target } = event;
  if ((target.name === 'start' || target.name === 'end') && target.value) target.value = normalizeTime(target.value);
});
shiftForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  let shift;
  try {
    shift = readShift();
  } catch (e) {
    $('shift-preview').textContent = e.message;
    $('shift-preview').classList.add('error');
    return;
  }
  const button = event.submitter;
  if (button) button.disabled = true; // 二度押しで二重に保存しない
  try {
    await save('shifts', shift);
    shiftForm.elements.mealPrice.value = '';
    shiftForm.elements.meal.value = '';
    toast(`保存しました(${dayLabel(shift.date)} ${yen(payout(shift))})`);
    show('list');
  } catch {
    toast('保存できませんでした');
  } finally {
    if (button) button.disabled = false;
  }
});

expenseForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = expenseForm.elements;
  $('expense-error').textContent = '';
  let entry;
  try {
    entry = makeEntry({
      date: f.date.value, type: f.type.value, amount: number(f.amount, NaN),
      category: f.category.value, method: f.method.value, memo: f.memo.value.trim(),
    });
    if (!entry.method) throw new Error('支払い方法を選んでください');
  } catch (e) {
    $('expense-error').textContent = e.message;
    return;
  }
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await save('expenses', entry);
    f.amount.value = '';
    f.memo.value = '';
    f.type.value = 'out'; // 次の入力は − に戻す
    for (const radio of expenseForm.querySelectorAll('[name="category"], [name="method"]')) radio.checked = false;
    toast(`保存しました(${entry.category} ${entry.type === 'in' ? '＋' : '−'}${yen(entry.amount)})`);
  } catch {
    toast('保存できませんでした');
  } finally {
    if (button) button.disabled = false;
  }
});

function fillSettings() {
  const f = settingsForm.elements;
  f.jobName1.value = state.settings.jobName1;
  f.jobName2.value = state.settings.jobName2;
  f.wage.value = state.settings.wage ?? '';
  f.wage2.value = state.settings.wage2 ?? '';
  f.limit.value = state.settings.limit ?? '';
  f.includeTransport.checked = state.settings.includeTransport;
}

settingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = settingsForm.elements;
  const wage = number(f.wage, null);
  const limit = number(f.limit, null);
  const wage2 = number(f.wage2, null);
  const valid = (n) => n === null || (Number.isSafeInteger(n) && n > 0);
  if (!valid(wage) || !valid(wage2) || !valid(limit)) {
    $('settings-error').textContent = '時給と上限は1以上の整数で入力してください';
    return;
  }
  $('settings-error').textContent = '';
  try {
    await db.saveSettings(upgradeSettings({
      ...state.settings, jobName1: f.jobName1.value, wage, jobName2: f.jobName2.value, wage2, limit,
      includeTransport: f.includeTransport.checked,
    }));
    await reload();
    fillSettings();
    toast('設定を保存しました');
  } catch {
    toast('保存できませんでした');
  }
});

async function deliver(content, extension, type) {
  const file = new File([content], `baito-note-backup-${todayJST()}.${extension}`, { type });
  // iPhoneのホーム画面アプリでは共有シートから「ファイルに保存」できるようにする
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  element('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

$('export-json').addEventListener('click', () => {
  const data = { app: 'baito-note', version: 1, exportedAt: new Date().toISOString(), ...state };
  deliver(JSON.stringify(data, null, 2), 'json', 'application/json');
});

// 共有シートは押した直後でないと開けないので、ここでは待たずに作る
$('export-xlsx').addEventListener('click', () => {
  deliver(toWorkbook(state), 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
});

$('import').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  try {
    const data = /\.xlsx$/i.test(file.name)
      ? await fromWorkbook(await file.arrayBuffer())
      : parseBackup(await file.text());
    const message = `今のデータをすべて置き換えます。\n`
      + `現在: シフト${state.shifts.length}件・収支${state.expenses.length}件\n`
      + `ファイル: シフト${data.shifts.length}件・収支${data.expenses.length}件`;
    if (!(await confirmDialog(message, '置き換える'))) return;
    await db.replaceAll(data);
    await reload();
    fillSettings();
    render();
    toast('読み込みました');
  } catch (e) {
    toast(e?.message || '読み込めませんでした');
  }
});

for (const button of document.querySelectorAll('nav button')) {
  button.addEventListener('click', () => {
    filter = { ...NO_FILTER };
    show(button.dataset.view);
  });
}
$('prev-month').addEventListener('click', () => { month = shiftMonth(month, -1); render(); });
$('next-month').addEventListener('click', () => { month = shiftMonth(month, 1); render(); });

// 分類のピクトグラム(24×24の線画)
const CATEGORY_ICONS = {
  'ご飯': 'M3 11h18a9 9 0 0 1-18 0zM9 20h6M8 7l12-4M10 8l11-2',
  '遊び': 'M7 7h10a5 5 0 0 1 5 5v2a3 3 0 0 1-5.5 1.700L15 14H9l-1.500 1.700A3 3 0 0 1 2 14v-2a5 5 0 0 1 5-5zM7 9.500v3M5.500 11h3M16 10h.01M18 12h.01',
  '交通費': 'M8 3h8a3 3 0 0 1 3 3v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a3 3 0 0 1 3-3zM5 11h14M9 14h.01M15 14h.01M8 17l-2 4M16 17l2 4',
  '彼女': 'M12 20S3 14.500 3 8.500A4.500 4.500 0 0 1 12 6a4.500 4.500 0 0 1 9 2.500C21 14.500 12 20 12 20z',
  '固定費': 'M3 11l9-8 9 8M5 9.500V21h14V9.500M10 21v-6h4v6',
  'ポイント': 'M12 3l2.700 5.600 6.100.800-4.500 4.200 1.100 6L12 16.700 6.600 19.600l1.100-6L3.200 9.400l6.100-.800z',
  '私用': 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 8 0 0 1 16 0',
};

function icon(path) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(NS, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

async function start() {
  // 分類ボタンはピクトグラムを大きく、下に名前を小さく出す
  $('category-buttons').replaceChildren(...BUTTON_CATEGORIES.map((name) => {
    const radio = element('input', { type: 'radio', name: 'category', value: name });
    radio.setAttribute('aria-label', name);
    return element('label', {}, radio, element('span', {},
      icon(CATEGORY_ICONS[name]), element('small', { textContent: name })));
  }));
  $('method-buttons').replaceChildren(...METHODS.map((name) => element('label', {},
    element('input', { type: 'radio', name: 'method', value: name }), element('span', { textContent: name }))));
  $('money-inputs').replaceChildren(...METHODS.map((name) => element('label', {}, name,
    element('input', { type: 'number', name, inputMode: 'numeric', min: '0', step: '1' }))));
  const options = (names) => [element('option', { value: '', textContent: 'すべて' }),
    ...names.map((name) => element('option', { value: name, textContent: name }))];
  $('filter-form').elements.method.replaceChildren(...options(METHODS));
  $('filter-form').elements.category.replaceChildren(...options([SALARY, ...BUTTON_CATEGORIES, MEAL]));
  depositForm.elements.method.replaceChildren(
    element('option', { value: '', textContent: '残高に入れない' }),
    ...METHODS.map((name) => element('option', { value: name, textContent: name })));
  depositForm.elements.month.value = today.slice(0, 7);
  shiftForm.elements.date.value = today;
  expenseForm.elements.date.value = today;
  try {
    await reload();
  } catch {
    toast('データを開けませんでした。プライベートモードではないか確認してください');
    return;
  }
  fillSettings();
  // 直近に保存したバイトを選んでおく
  const latest = [...state.shifts].sort((a, b) => a.id.localeCompare(b.id)).at(-1);
  shiftForm.elements.job.value = String(latest?.job ?? 1);
  prefillShift(selectedJob());
  show('home');
}

start();

document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDate(); });
window.addEventListener('pageshow', refreshDate);
setInterval(refreshDate, 30 * 1000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
