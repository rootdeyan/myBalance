/* myBalance core: money maths, validation and backup formats. No DOM and no storage, so tests/core.test.mjs can run it in Node.
   Amounts are stored as euros with at most 2 decimals (the format the app always had) and summed as whole cents. */
'use strict';
const Core = (() => {
  const SCHEMA = 1;
  const TYPES = ['income', 'expense', 'saving'];
  const MAX_CENTS = 99999999;            // 999.999,99 €
  const MAX_DESC = 100;
  const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const TS_MIN = Date.UTC(2000, 0, 1), TS_MAX = Date.UTC(2100, 0, 1);

  const cents = eur => Math.round(Number(eur) * 100);
  const eur = c => c / 100;
  const pad = n => String(n).padStart(2, '0');
  const monthKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const shift = (k, n) => { const [y, m] = k.split('-').map(Number), d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const newId = () => (globalThis.crypto?.randomUUID?.() || 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const plain = o => o !== null && typeof o === 'object' && !Array.isArray(o);

  /* ── transactions ── */
  function cleanDesc(s) { return typeof s === 'string' ? s.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, MAX_DESC) : ''; }
  /* a checked copy of a transaction, or a reason string */
  function checkTx(t) {
    if (!plain(t)) return 'not an entry';
    const desc = cleanDesc(t.desc);
    if (!desc) return 'no description';
    const c = cents(t.amt);
    if (!Number.isFinite(c) || c < 1 || c > MAX_CENTS) return 'bad amount';
    if (!TYPES.includes(t.type)) return 'bad type';
    const ts = Number(t.ts);
    if (!Number.isInteger(ts) || ts < TS_MIN || ts > TS_MAX) return 'bad date';
    const out = { id: typeof t.id === 'string' && /^[\w-]{1,64}$/.test(t.id) ? t.id : newId(), desc, amt: eur(c), type: t.type, ts };
    if (t.salary === true && t.type === 'income') out.salary = true;
    if (t.type === 'saving' && typeof t.goal === 'string' && /^[\w-]{1,64}$/.test(t.goal)) out.goal = t.goal;
    if (typeof t.occ === 'string' && /^[\w-]{1,64}:\d{4}-\d{2}$/.test(t.occ)) out.occ = t.occ;
    return out;
  }
  /* same entry seen twice: same time, amount, type and description */
  const dupKey = t => `${t.ts}|${cents(t.amt)}|${t.salary ? 'salary' : t.type}|${t.desc.toLocaleLowerCase()}`;

  /* ── months ── */
  function totals(m) {
    let inc = 0, exp = 0, sav = 0;
    for (const t of m.tx) { const c = cents(t.amt); if (t.type === 'income') inc += c; else if (t.type === 'saving') sav += c; else exp += c; }
    m.income = eur(inc); m.expense = eur(exp); m.saved = eur(sav);
    return m;
  }
  /* money moved to savings leaves the balance but is not spending */
  const netCents = m => cents(m.income) - cents(m.expense) - cents(m.saved || 0);
  const net = m => eur(netCents(m));
  const balance = m => eur(cents(m.carry) + netCents(m));
  /* Recompute every month: totals, then carries in date order. Fills months with no entries between the first month
     and `until` (normally the current month), so a month the app was never opened in still carries the balance on.
     The first month keeps the carry it has (from an old backup it can be non-zero). */
  function rebuild(months, until) {
    const keys = Object.keys(months).filter(k => MONTH_RE.test(k)).sort();
    if (!keys.length) return months;
    const last = until && until > keys[keys.length - 1] ? until : keys[keys.length - 1];
    let prev = null;
    for (let k = keys[0]; k <= last; k = shift(k, 1)) {
      const m = months[k] || (months[k] = { income: 0, expense: 0, saved: 0, carry: 0, tx: [] });
      totals(m);
      if (prev) m.carry = eur(cents(prev.carry) + netCents(prev));
      else m.carry = eur(cents(m.carry || 0));
      prev = m;
    }
    return months;
  }
  /* bring stored months up to date: ids, cent-exact amounts, valid entries only. Never drops a month. */
  function migrate(raw) {
    const months = {}, dropped = [];
    if (!plain(raw)) return { months, changed: true, dropped };
    let changed = false;
    for (const k of Object.keys(raw)) {
      if (BAD_KEYS.has(k) || !MONTH_RE.test(k) || !plain(raw[k])) { dropped.push(k); changed = true; continue; }
      const src = raw[k], tx = [];
      for (const t of Array.isArray(src.tx) ? src.tx : []) {
        const c = checkTx(t);
        if (typeof c === 'string') { dropped.push(`${k}: ${c}`); changed = true; continue; }
        if (c.id !== t.id || c.amt !== t.amt || c.desc !== t.desc) changed = true;
        tx.push(c);
      }
      months[k] = { income: 0, expense: 0, saved: 0, carry: Number.isFinite(Number(src.carry)) ? Number(src.carry) : 0, tx };
    }
    return { months, changed, dropped };
  }
  /* add incoming months into existing ones, skipping entries already there (same id, or same time/amount/type/text) */
  function merge(existing, incoming) {
    const out = JSON.parse(JSON.stringify(existing)), ids = new Set(), keys = new Set();
    Object.values(out).forEach(m => m.tx.forEach(t => { ids.add(t.id); keys.add(dupKey(t)); }));
    let added = 0, dups = 0;
    for (const [k, m] of Object.entries(incoming)) {
      const dest = out[k] || (out[k] = { income: 0, expense: 0, saved: 0, carry: m.carry || 0, tx: [] });
      for (const t of m.tx) {
        if (ids.has(t.id) || keys.has(dupKey(t))) { dups++; continue; }
        ids.add(t.id); keys.add(dupKey(t)); dest.tx.push(t); added++;
      }
    }
    return { months: out, added, dups };
  }
  const countTx = months => Object.values(months).reduce((s, m) => s + m.tx.length, 0);

  /* ── other stored lists ── */
  function checkRecurring(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(r => plain(r) && typeof r.id === 'string' && /^[\w-]{1,64}$/.test(r.id) && cleanDesc(r.desc)
      && cents(r.amt) >= 1 && cents(r.amt) <= MAX_CENTS && Number.isInteger(r.day) && r.day >= 1 && r.day <= 31 && MONTH_RE.test(r.posted))
      .map(r => ({ id: r.id, desc: cleanDesc(r.desc), amt: eur(cents(r.amt)), day: r.day, posted: r.posted }));
  }
  function checkGoals(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(g => plain(g) && typeof g.id === 'string' && /^[\w-]{1,64}$/.test(g.id) && cleanDesc(g.name) && cents(g.target) >= 1 && cents(g.target) <= MAX_CENTS)
      .map(g => ({ id: g.id, name: cleanDesc(g.name).slice(0, 60), target: eur(cents(g.target)) }));
  }

  /* ── backups ── */
  const f2 = n => Number(n).toFixed(2);
  const RATE = 1.95583;
  function stamp(ts) { const d = new Date(ts); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(-2)} | ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  /* the readable .txt format the app always wrote; old files restore unchanged */
  function toTxt(months, now = Date.now()) {
    let txt = 'SALARY TRACKER BACKUP - ' + new Date(now).toLocaleString() + '\n' + '='.repeat(50) + '\n\n';
    for (const mk of Object.keys(months).sort()) {
      const m = months[mk], fin = balance(m);
      txt += `MONTH: ${mk}\n${'-'.repeat(40)}\n`;
      txt += `Carry from previous: ${f2(m.carry)} €\nTotal Income: ${f2(m.income)} €\nTotal Expense: ${f2(m.expense)} €\nTotal Saved: ${f2(m.saved || 0)} €\n`;
      txt += `Final Balance: ${f2(fin)} € (≈ ${f2(fin * RATE)} BGN)\n\nTRANSACTIONS:\n`;
      if (!m.tx.length) txt += '  (No transactions)\n';
      for (const t of m.tx) txt += `  [${stamp(t.ts)}|${t.ts}] ${t.type === 'income' ? '+' : '-'}${f2(t.amt)} € (≈ ${f2(t.amt * RATE)} BGN) - ${t.salary ? 'SALARY' : t.type.toUpperCase()} - ${t.desc}${t.goal ? ` {goal:${t.goal}}` : ''}\n`;
      txt += '\n' + '='.repeat(50) + '\n\n';
    }
    return txt;
  }
  /* → { months, errors } ; months holds checked entries only */
  function parseTxt(content) {
    const months = {}, errors = [];
    let cur = null;
    String(content).split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      if (line.startsWith('MONTH:')) {
        const k = line.slice(6).trim();
        if (!MONTH_RE.test(k)) { errors.push(`line ${i + 1}: bad month "${k.slice(0, 20)}"`); cur = null; return; }
        cur = months[k] || (months[k] = { income: 0, expense: 0, saved: 0, carry: 0, tx: [] });
      } else if (line.startsWith('Carry from previous:') && cur) {
        const n = parseFloat(line.slice(20)); if (Number.isFinite(n)) cur.carry = eur(cents(n));
      } else if (line.startsWith('[')) {
        const m = line.match(/^\[(.*?)\|(\d+)\]\s*([+-])(\d+(?:\.\d+)?)\s*€.*?-\s*(INCOME|EXPENSE|SAVING|SALARY)\s*-\s*(.*)$/i);
        if (!m || !cur) { errors.push(`line ${i + 1}: not an entry`); return; }
        const g = m[6].match(/^(.*?)\s*\{goal:([\w-]+)\}$/), kind = m[5].toLowerCase();
        const c = checkTx({ desc: g ? g[1] : m[6], amt: Number(m[4]), type: kind === 'salary' ? 'income' : kind, salary: kind === 'salary', ts: Number(m[2]), goal: g && g[2] });
        if (typeof c === 'string') errors.push(`line ${i + 1}: ${c}`); else cur.tx.push(c);
      }
    });
    return { months, errors };
  }
  /* full backup: everything the app stores */
  function toJson(state, now = Date.now()) {
    return { app: 'myBalance', schema: SCHEMA, exported: new Date(now).toISOString(),
      data: { months: state.months, recurring: state.recurring || [], goals: state.goals || [], settings: state.settings || {} } };
  }
  /* → { months, recurring, goals, settings, errors } or throws on a file that is not a myBalance backup */
  function parseJson(obj) {
    if (!plain(obj) || obj.app !== 'myBalance' || !plain(obj.data)) throw new Error('not a myBalance backup');
    if (!(Number.isInteger(obj.schema) && obj.schema >= 1 && obj.schema <= SCHEMA)) throw new Error('backup from a newer version');
    const d = obj.data, mig = migrate(d.months);
    const s = plain(d.settings) ? d.settings : {}, settings = {};
    if (['light', 'dark'].includes(s.theme)) settings.theme = s.theme;
    if (['en', 'bg', 'it'].includes(s.lang)) settings.lang = s.lang;
    return { months: mig.months, recurring: checkRecurring(d.recurring), goals: checkGoals(d.goals), settings, errors: mig.dropped };
  }
  /* spreadsheet export: ; separated, comma decimals (opens right in Bulgarian and Italian Excel), UTF-8 with BOM */
  function toCsv(months, goals = []) {
    const name = id => (goals.find(g => g.id === id) || {}).name || '';
    const cell = v => { const s = String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = v => /^[=+\-@\t\r]/.test(v) ? "'" + v : v;   // a leading ' stops a spreadsheet running text as a formula
    const num = n => f2(n).replace('.', ',');
    const rows = [['date', 'time', 'type', 'description', 'amount_eur', 'amount_bgn', 'goal']];
    const all = Object.values(months).flatMap(m => m.tx).sort((a, b) => a.ts - b.ts);
    for (const t of all) {
      const d = new Date(t.ts), sign = t.type === 'income' ? 1 : -1;
      rows.push([`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}:${pad(d.getMinutes())}`,
        t.salary ? 'salary' : t.type, text(t.desc), num(sign * t.amt), num(sign * t.amt * RATE), t.goal ? text(name(t.goal)) : '']);
    }
    return '﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n') + '\r\n';
  }

  /* ── password-protected backup: PBKDF2-SHA-256 → AES-256-GCM, browser Web Crypto only ── */
  const ITER = 600000;
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function key(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(text, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt, ITER), new TextEncoder().encode(text));
    return { app: 'myBalance', encrypted: 'AES-GCM', kdf: 'PBKDF2-SHA-256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) };
  }
  const isEncrypted = o => plain(o) && o.app === 'myBalance' && o.encrypted === 'AES-GCM';
  /* throws on a wrong password or a changed file (GCM checks both) */
  async function decrypt(o, password) {
    if (!isEncrypted(o) || !(o.iter >= 100000 && o.iter <= 10000000)) throw new Error('not an encrypted myBalance backup');
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, await key(password, unb64(o.salt), o.iter), unb64(o.data));
    return new TextDecoder().decode(plainBuf);
  }

  /* entries of the old v1 page (localStorage mst_transactions): EUR as is, BGN at the fixed rate; other currencies have no fixed rate and are left out */
  function fromV1(list) {
    const months = {}, errors = [];
    (Array.isArray(list) ? list : []).forEach((x, i) => {
      const cur = x && x.currency, amt = Number(x && x.amount);
      if (cur !== 'EUR' && cur !== 'BGN') return errors.push(`v1 #${i + 1}: ${cur || '?'} not converted`);
      const t = checkTx({ desc: x.desc, amt: cur === 'BGN' ? amt / RATE : amt, type: x.type, ts: Date.parse(x.date) });
      if (typeof t === 'string') return errors.push(`v1 #${i + 1}: ${t}`);
      // id from the entry itself, so adding the same v1 data twice finds the duplicates
      t.id = 'v1-' + t.ts + '-' + cents(t.amt);
      const k = monthKey(t.ts);
      (months[k] ||= { income: 0, expense: 0, saved: 0, carry: 0, tx: [] }).tx.push(t);
    });
    Object.values(months).forEach(totals);
    return { months, errors };
  }

  return { SCHEMA, cents, eur, monthKey, shift, newId, checkTx, dupKey, totals, net, balance, rebuild, migrate, merge, countTx,
    checkRecurring, checkGoals, toTxt, parseTxt, toJson, parseJson, toCsv, encrypt, decrypt, isEncrypted, fromV1, MONTH_RE };
})();
if (typeof module !== 'undefined') module.exports = Core;
