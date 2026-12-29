// 円グラフ(ドーナツ型)のデータと描画
import { BUTTON_CATEGORIES, MEAL } from './calc.js';

// 色の番号は項目ごとに固定。給料(＋)と賄い(−)は同じグラフに出ないので8番を分け合う。
const slotOf = (name) => (name === '給料' || name === MEAL ? 8 : BUTTON_CATEGORIES.indexOf(name) + 1);
const positive = (items) => items.filter((x) => x.value > 0);

// summary は summarizeMonth、balanceList は balances().list の結果
export function chartData(summary, balanceList) {
  const byName = Object.fromEntries(summary.byCategory.map((c) => [c.name, c]));
  // filter は、押したときに記録ページで絞り込む条件
  const item = (name, value, type) => ({ name, value, slot: slotOf(name), filter: { type, category: name } });
  return {
    plus: positive([
      item('給料', summary.deposited, 'in'),
      ...BUTTON_CATEGORIES.map((name) => item(name, byName[name].income, 'in')),
      // 以前の版で＋の「賄い」を記録していた場合も落とさない(給料と同じ色になるので名前で区別)
      item(MEAL, byName[MEAL].income, 'in'),
    ]),
    minus: positive([...BUTTON_CATEGORIES, MEAL].map((name) => item(name, byName[name].spent, 'out'))),
    money: positive(balanceList.map((b, i) => ({ name: b.method, value: b.amount, slot: i + 1, filter: { method: b.method } }))),
  };
}

// 合計がちょうど100になる整数の割合(余りの大きい順に1ずつ足す)
export function percentages(values) {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((v) => (v * 100) / total);
  const result = exact.map(Math.floor);
  const order = exact.map((v, i) => [v - result[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0, rest = 100 - result.reduce((a, b) => a + b, 0); k < rest; k++) result[order[k][1]]++;
  return result;
}

const SVG = 'http://www.w3.org/2000/svg';

export function drawDonut(svg, slices, onSelect) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  const ring = (slot, length, start) => {
    const circle = document.createElementNS(SVG, 'circle');
    for (const [key, value] of Object.entries({
      cx: 50, cy: 50, r: 41, pathLength: 100, transform: 'rotate(-90 50 50)',
      'stroke-dasharray': `${length} ${100 - length}`, 'stroke-dashoffset': -start,
    })) circle.setAttribute(key, value);
    circle.setAttribute('class', slot ? `slice s${slot}` : 'slice empty');
    return circle;
  };
  if (!total) {
    svg.replaceChildren(ring(0, 100, 0));
    return;
  }
  const gap = slices.length > 1 ? 0.6 : 0;
  let start = 0;
  svg.replaceChildren(...slices.map((s) => {
    const length = (s.value * 100) / total;
    const circle = ring(s.slot, Math.max(length - gap, 0.3), start);
    circle.addEventListener('click', () => onSelect(s));
    start += length;
    return circle;
  }));
}
