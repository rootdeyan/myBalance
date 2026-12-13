// Run: node --test tests/   (Node 20+, no packages). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const Core = createRequire(import.meta.url)('../core.js');

const ts = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const tx = (desc, amt, type, t, extra = {}) => ({ id: 'id-' + desc + t, desc, amt, type, ts: t, ...extra });
const month = (...list) => ({ income: 0, expense: 0, saved: 0, carry: 0, tx: list });
const bal = (months, k) => Core.balance(months[k]);

test('cents: sums are exact', () => {
  const m = Core.totals(month(tx('a', 0.1, 'expense', ts(2026, 1, 1)), tx('b', 0.2, 'expense', ts(2026, 1, 2)), tx('c', 0.3, 'expense', ts(2026, 1, 3))));
  assert.equal(m.expense, 0.6);
});

test('carry flows through every month, across a year change', () => {
  const months = { '2025-11': month(tx('pay', 1000, 'income', ts(2025, 11, 10))), '2025-12': month(tx('rent', 300, 'expense', ts(2025, 12, 1))), '2026-01': month() };
  Core.rebuild(months);
  assert.equal(bal(months, '2025-11'), 1000);
  assert.equal(months['2025-12'].carry, 1000);
  assert.equal(bal(months, '2026-01'), 700);
});

test('a month never opened is filled in and keeps the balance (was lost before)', () => {
  const months = { '2026-10': month(tx('pay', 100, 'income', ts(2026, 10, 5))) };
  Core.rebuild(months, '2026-12');
  assert.ok(months['2026-11']);
  assert.equal(months['2026-11'].carry, 100);
  assert.equal(bal(months, '2026-12'), 100);
});

test('deleting an entry in an earlier month updates later balances (was stale before)', () => {
  const months = { '2026-10': month(tx('pay', 100, 'income', ts(2026, 10, 5))), '2026-11': month(), '2026-12': month() };
  Core.rebuild(months);
  assert.equal(bal(months, '2026-12'), 100);
  months['2026-10'].tx.splice(0, 1);
  Core.rebuild(months);
  assert.equal(bal(months, '2026-12'), 0);
});

test('undo: putting the entry back restores later balances', () => {
  const pay = tx('pay', 250.55, 'income', ts(2026, 10, 5));
  const months = { '2026-10': month(pay), '2026-11': month() };
  Core.rebuild(months);
  months['2026-10'].tx = []; Core.rebuild(months);
  months['2026-10'].tx.push(pay); Core.rebuild(months);
  assert.equal(bal(months, '2026-11'), 250.55);
});

test('moving an entry to another month moves its effect', () => {
  const e = tx('tv', 400, 'expense', ts(2026, 11, 3));
  const months = { '2026-10': month(tx('pay', 1000, 'income', ts(2026, 10, 1))), '2026-11': month(e), '2026-12': month() };
  Core.rebuild(months);
  assert.equal(bal(months, '2026-11'), 600);
  months['2026-11'].tx = []; e.ts = ts(2026, 12, 3); months['2026-12'].tx.push(e); Core.rebuild(months);
  assert.equal(bal(months, '2026-11'), 1000);
  assert.equal(bal(months, '2026-12'), 600);
});

test('negative balances carry as negative', () => {
  const months = { '2026-01': month(tx('rent', 500, 'expense', ts(2026, 1, 1))), '2026-02': month(tx('pay', 200.1, 'income', ts(2026, 2, 1))) };
  Core.rebuild(months);
  assert.equal(months['2026-02'].carry, -500);
  assert.equal(bal(months, '2026-02'), -299.9);
});

test('savings leave the balance but are not spending', () => {
  const m = Core.totals(month(tx('pay', 1000, 'income', ts(2026, 1, 1)), tx('save', 200, 'saving', ts(2026, 1, 2)), tx('food', 50, 'expense', ts(2026, 1, 3))));
  assert.equal(m.expense, 50); assert.equal(m.saved, 200); assert.equal(Core.net(m), 750);
});

test('checkTx: validates and cleans', () => {
  assert.equal(Core.checkTx({ desc: 'x', amt: 0, type: 'expense', ts: ts(2026, 1, 1) }), 'bad amount');
  assert.equal(Core.checkTx({ desc: 'x', amt: 1e9, type: 'expense', ts: ts(2026, 1, 1) }), 'bad amount');
  assert.equal(Core.checkTx({ desc: 'x', amt: 1, type: 'gift', ts: ts(2026, 1, 1) }), 'bad type');
  assert.equal(Core.checkTx({ desc: 'x', amt: 1, type: 'income', ts: 5 }), 'bad date');
  assert.equal(Core.checkTx({ desc: '  ', amt: 1, type: 'income', ts: ts(2026, 1, 1) }), 'no description');
  const c = Core.checkTx({ desc: '<b>Кафе</b>', amt: 2.505, type: 'expense', ts: ts(2026, 1, 1) });
  assert.equal(c.desc, 'bКафе/b'); assert.equal(c.amt, 2.51); assert.ok(c.id);
  assert.equal(Core.checkTx({ desc: 'x', amt: 1, type: 'expense', ts: ts(2026, 1, 1), salary: true }).salary, undefined);
});

test('migrate: adds ids, keeps entries, rejects bad month keys', () => {
  const raw = JSON.parse('{"2026-01":{"income":1,"expense":0,"carry":0,"tx":[{"desc":"Заплата","amt":1,"type":"income","salary":true,"ts":' + ts(2026, 1, 1) + '}]},"__proto__":{"tx":[]},"2026-13":{"tx":[]}}');
  const { months, changed, dropped } = Core.migrate(raw);
  assert.equal(changed, true);
  assert.deepEqual(Object.keys(months), ['2026-01']);
  assert.ok(months['2026-01'].tx[0].id);
  assert.equal(months['2026-01'].tx[0].salary, true);
  assert.equal(dropped.length, 2);
  assert.equal(Object.getPrototypeOf(months), Object.prototype);
  assert.equal(Core.migrate(months).changed, false);   // a second run changes nothing
});

test('merge: skips duplicates by id and by content', () => {
  const a = tx('Лидл', 52.1, 'expense', ts(2026, 12, 11));
  const existing = { '2026-12': month(a) };
  const incoming = { '2026-12': month({ ...a }, { ...a, id: 'other' }, tx('new', 5, 'expense', ts(2026, 12, 12))), '2027-01': month(tx('pay', 9, 'income', ts(2027, 1, 1))) };
  const r = Core.merge(existing, incoming);
  assert.equal(r.added, 2); assert.equal(r.dups, 2);
  assert.equal(existing['2026-12'].tx.length, 1);   // input untouched
});

test('txt: round trip keeps entries, salary and goal; old files still parse', () => {
  const months = Core.rebuild({ '2026-12': month(tx('Заплата', 1650, 'income', ts(2026, 12, 10), { salary: true }), tx('Кола', 200, 'saving', ts(2026, 12, 11), { goal: 'gcar' })) });
  const back = Core.parseTxt(Core.toTxt(months));
  assert.deepEqual(back.errors, []);
  const t = back.months['2026-12'].tx;
  assert.equal(t.length, 2); assert.equal(t[0].salary, true); assert.equal(t[1].goal, 'gcar'); assert.equal(t[1].type, 'saving');
  const old = 'MONTH: 2025-05\nCarry from previous: 10.00 €\nTRANSACTIONS:\n  [01.05.25 | 10:00|1746086400000] +5.50 € (≈ 10.76 BGN) - INCOME - Gift\n';
  const o = Core.parseTxt(old);
  assert.equal(o.months['2025-05'].carry, 10); assert.equal(o.months['2025-05'].tx[0].amt, 5.5);
});

test('txt: bad and malicious lines are reported, not imported', () => {
  const r = Core.parseTxt('MONTH: __proto__\nMONTH: 2026-01\n  [x|1] +0.00 € - INCOME - zero\n  [x|' + ts(2026, 1, 1) + '] +5.00 € - EXPENSE - <img src=x onerror=alert(1)>\n  [garbage\n');
  assert.equal(r.months['2026-01'].tx.length, 1);
  assert.ok(!r.months['2026-01'].tx[0].desc.includes('<'));
  assert.equal(r.errors.length, 3);
  assert.equal(Object.getPrototypeOf(r.months), Object.prototype);
});

test('json: full round trip, and foreign or newer files are refused', () => {
  const state = { months: Core.rebuild({ '2026-12': month(tx('a', 1, 'expense', ts(2026, 12, 1))) }),
    recurring: [{ id: 'r1', desc: 'Netflix', amt: 13.99, day: 15, posted: '2026-11' }, { id: 'bad', desc: '', amt: 1, day: 1, posted: '2026-11' }],
    goals: [{ id: 'g1', name: 'Кола', target: 2000 }], settings: { theme: 'dark', lang: 'bg', evil: 1 } };
  const back = Core.parseJson(JSON.parse(JSON.stringify(Core.toJson(state))));
  assert.equal(back.months['2026-12'].tx.length, 1);
  assert.equal(back.recurring.length, 1); assert.equal(back.goals[0].name, 'Кола');
  assert.deepEqual(back.settings, { theme: 'dark', lang: 'bg' });
  assert.throws(() => Core.parseJson({ app: 'other' }));
  assert.throws(() => Core.parseJson({ app: 'myBalance', schema: 99, data: {} }));
});

test('csv: separators, comma decimals, formula injection blocked', () => {
  const csv = Core.toCsv({ '2026-12': month(tx('=HYPERLINK("x")', 12.5, 'expense', ts(2026, 12, 1)), tx('a;b', 1, 'income', ts(2026, 12, 2))) });
  assert.ok(csv.startsWith('﻿date;time;type'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")";-12,50`));
  assert.ok(csv.includes('"a;b";1,00'));
  assert.ok(csv.includes(';-12,50;-24,45;'));   // numbers stay numbers
});

test('encrypted backup: round trip, wrong password and changed file fail', async () => {
  const enc = await Core.encrypt('{"hello":"свят"}', 'correct horse');
  assert.ok(Core.isEncrypted(enc)); assert.ok(!JSON.stringify(enc).includes('свят'));
  assert.equal(await Core.decrypt(enc, 'correct horse'), '{"hello":"свят"}');
  await assert.rejects(Core.decrypt(enc, 'wrong'));
  const bad = { ...enc, data: enc.data.slice(0, -4) + 'AAAA' };
  await assert.rejects(Core.decrypt(bad, 'correct horse'));
});

test('v1: EUR and BGN converted, USD and broken entries left out, repeat import is all duplicates', () => {
  const list = [
    { desc: 'Pay', amount: 1000, type: 'income', currency: 'EUR', symbol: '€', date: '2025-03-05T10:00:00.000Z' },
    { desc: 'Market', amount: 19.56, type: 'expense', currency: 'BGN', symbol: 'лв', date: '2025-03-06T10:00:00.000Z' },
    { desc: 'App', amount: 5, type: 'expense', currency: 'USD', symbol: '$', date: '2025-03-07T10:00:00.000Z' },
    { desc: '', amount: 'x', type: 'expense', currency: 'EUR', date: 'nope' },
  ];
  const { months, errors } = Core.fromV1(list);
  assert.equal(Core.countTx(months), 2);
  assert.equal(errors.length, 2);
  const m = months['2025-03'];
  assert.equal(m.income, 1000);
  assert.equal(m.expense, 10);   // 19.56 BGN / 1.95583
  assert.equal(Core.merge(months, Core.fromV1(list).months).dups, 2);
  assert.deepEqual(Core.fromV1(null), { months: {}, errors: [] });
});
