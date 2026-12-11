/* ==========================================================================
   Banco de pruebas del registro (solo para probar en la compu, nunca se publica)
   --------------------------------------------------------------------------
   Corre el Apps Script de verdad (tools/voucher-apps-script.gs) en Node, con una planilla
   simulada en memoria, y lo atiende en http://127.0.0.1:8787/exec como si fuera Google.
   Las consultas a Firebase van al simulador (firebase/firebase.json: cuentas en 9099, base en 9000).

   Uso:
     1. Simulador de Firebase:  cd firebase && firebase emulators:start --only auth,database
     2. Este banco:             node tools/banco-pruebas.mjs
     3. La página en modo de prueba: http://localhost:3000/?emu=1 (queda en ese navegador; ?emu=0 lo saca)
   Extras:
     GET  /hojas            → todas las hojas (para revisar qué quedó anotado)
     POST /reset            → planilla vacía
     POST /eval {code}      → corre código dentro del script (para preparar datos de prueba)
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const GS = path.join(ROOT, 'tools', 'voucher-apps-script.gs');
const PORT = Number(process.env.PORT || 8787);
const NS = 'vikingo-juego-en-linea-default-rtdb';
const EPOCH = Date.UTC(1899, 11, 30); // el 0 de las planillas

/* ---------- fecha con la zona del script ---------- */
function formatDate(d, tz, pattern) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz || 'America/Argentina/Cordoba', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(new Date(d)).map((p) => [p.type, p.value]));
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss|EEE/g, (t) => ({ yyyy: parts.year, MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second, EEE: parts.weekday }[t]));
}

/* ---------- planilla en memoria ---------- */
const colNum = (l) => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const isDuration = (f) => /\[h\]/.test(f || '');
function mkSheet(name) {
  const data = [];
  const formats = {}; // columna (1..) → formato
  const sh = {
    __name: name, __data: data, __formats: formats,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(0, ...data.map((r) => r.length)),
    appendRow: (r) => { data.push(r.map((v, j) => store(v, formats[j + 1]))); return sh; },
    setFrozenRows() {}, setColumnWidth() {}, setColumnWidths() {},
    insertChart() {}, getCharts: () => [],
    newChart() { const b = { setChartType: () => b, addRange: () => b, setNumHeaders: () => b, setPosition: () => b, setOption: () => b, build: () => ({}) }; return b; },
    deleteRows(start, n) { data.splice(start - 1, n); },
    getDataRange() { return sh.getRange(1, 1, Math.max(1, data.length), Math.max(1, sh.getLastColumn())); },
    getRange(a, c, nr = 1, nc = 1) {
      let r0, c0;
      if (typeof a === 'string') {
        const m = a.match(/^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/);
        c0 = colNum(m[1]); r0 = m[2] ? +m[2] : 1;
        nc = m[3] ? colNum(m[3]) - c0 + 1 : 1;
        nr = m[2] && m[4] ? +m[4] - r0 + 1 : (m[2] ? (m[3] && !m[4] ? Math.max(1, data.length - r0 + 1) : 1) : Math.max(1, data.length));
      } else { r0 = a; c0 = c; }
      const raw = (r, cc) => (data[r - 1] || [])[cc - 1] ?? '';
      const get = (r, cc) => { const v = raw(r, cc); return isDuration(formats[cc]) && typeof v === 'number' && r > 1 ? new Date(EPOCH + v * 864e5) : v; };
      const disp = (r, cc) => {
        const v = raw(r, cc);
        if (v === '' || v == null) return '';
        if (isDuration(formats[cc]) && typeof v === 'number') { const t = Math.round(v * 86400); return `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
        if (v instanceof Date) return formatDate(v, 'America/Argentina/Cordoba', 'dd/MM/yyyy HH:mm');
        return String(v);
      };
      const set = (r, cc, v) => { while (data.length < r) data.push([]); data[r - 1][cc - 1] = store(v, formats[cc]); };
      const each = (fn) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) fn(r0 + i, c0 + j, i, j); };
      const grid = (fn) => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => fn(r0 + i, c0 + j)));
      const rg = {
        getRow: () => r0,
        getValues: () => grid(get),
        getValue: () => get(r0, c0),
        getDisplayValues: () => grid(disp),
        getDisplayValue: () => disp(r0, c0),
        setValues: (v) => { v.forEach((row, i) => row.forEach((x, j) => set(r0 + i, c0 + j, x))); return rg; },
        setFormulas: (v) => rg.setValues(v),
        setValue: (v) => { each((r, cc) => set(r, cc, v)); return rg; },
        setFormula: (v) => rg.setValue(v),
        clearContent: () => { each((r, cc) => { if (data[r - 1]) data[r - 1][cc - 1] = ''; }); return rg; },
        setNumberFormat: (f) => { for (let j = 0; j < nc; j++) formats[c0 + j] = f; return rg; },
        setFontWeight: () => rg, setBackground: () => rg, setFontSize: () => rg, setFontColor: () => rg, setDataValidation: () => rg, setWrap: () => rg, setNote: () => rg,
        createTextFinder: (t) => ({ matchEntireCell: () => ({ findNext: () => {
          for (let i = 0; i < data.length; i++) if (String(raw(i + 1, c0)) === t) return { getRow: () => i + 1 };
          return null; } }) }),
      };
      return rg;
    },
  };
  return sh;
}
// una fecha escrita en una columna de duración se guarda como número de días (como hace la planilla)
function store(v, fmt) {
  if (isDuration(fmt) && v instanceof Date) return (v.getTime() - EPOCH) / 864e5;
  return v;
}
let sheets = {};
const SpreadsheetApp = {
  getActiveSpreadsheet: () => ({
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = mkSheet(n)),
    getSheets: () => Object.values(sheets),
  }),
  newDataValidation: () => { const b = { requireValueInList: () => b, setAllowInvalid: () => b, build: () => ({}) }; return b; },
};

/* ---------- caché, bloqueo y demás servicios ---------- */
const cacheStore = new Map();
const CacheService = { getScriptCache: () => ({
  get: (k) => { const e = cacheStore.get(k); if (!e) return null; if (e.until < Date.now()) { cacheStore.delete(k); return null; } return e.v; },
  put: (k, v, secs = 600) => { if (String(v).length > 100000) throw new Error('Argumento demasiado grande'); cacheStore.set(k, { v: String(v), until: Date.now() + secs * 1000 }); },
  remove: (k) => cacheStore.delete(k),
}) };
const LockService = { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) };
const Utilities = { formatDate, getUuid: () => crypto.randomUUID() };
const sent = [];
const MailApp = { sendEmail: (...a) => { sent.push(a); } };
const Session = { getEffectiveUser: () => ({ getEmail: () => 'dueno@prueba.local' }) };
const ScriptApp = { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, everyHours: () => b, create: () => ({}) }; return b; } };
const Charts = { ChartType: { COLUMN: 'COLUMN', LINE: 'LINE' } };
const ContentService = { createTextOutput: (t) => ({ setMimeType: () => t, toString: () => t }), MimeType: { JSON: 'json' } };
const Logger = { log: (...a) => console.log('[Logger]', ...a) };

/** UrlFetchApp: Firebase → simuladores locales (con curl, que es sincrónico como en Google) */
const UrlFetchApp = {
  fetch(url, opts = {}) {
    let u = String(url);
    if (u.startsWith('https://identitytoolkit.googleapis.com/')) u = u.replace('https://', 'http://127.0.0.1:9099/');
    else if (u.startsWith(`https://${NS}.firebaseio.com`)) u = u.replace(`https://${NS}.firebaseio.com`, 'http://127.0.0.1:9000') + (u.includes('?') ? '&' : '?') + 'ns=' + NS;
    else return { getResponseCode: () => 404, getContentText: () => '' };
    const args = ['-s', '-o', '-', '-w', '\n%{http_code}', '-X', (opts.method || 'get').toUpperCase(), u];
    if (opts.contentType) args.push('-H', 'Content-Type: ' + opts.contentType);
    Object.entries(opts.headers || {}).forEach(([k, v]) => args.push('-H', `${k}: ${v}`));
    let input;
    if (opts.payload != null) { args.push('--data-binary', '@-'); input = String(opts.payload); }
    const outp = execFileSync('curl', args, { input, encoding: 'utf8' });
    const i = outp.lastIndexOf('\n');
    const body = outp.slice(0, i), code = Number(outp.slice(i + 1));
    return { getResponseCode: () => code, getContentText: () => body };
  },
};

/* ---------- el script ---------- */
const ctx = vm.createContext({ SpreadsheetApp, CacheService, LockService, Utilities, MailApp, Session, ScriptApp, Charts, ContentService, Logger, UrlFetchApp, console, Date, JSON, Math });
vm.runInContext(fs.readFileSync(GS, 'utf8') + '\n;globalThis.__doPost = doPost;', ctx, { filename: 'voucher-apps-script.gs' });

const server = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json; charset=utf-8' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    try {
      if (req.url.startsWith('/hojas')) {
        const outj = Object.fromEntries(Object.entries(sheets).map(([n, s]) => [n, s.__data]));
        res.writeHead(200, cors); res.end(JSON.stringify(outj)); return;
      }
      if (req.url.startsWith('/reset')) { sheets = {}; cacheStore.clear(); res.writeHead(200, cors); res.end('{"ok":true}'); return; }
      if (req.url.startsWith('/eval')) {
        const r = vm.runInContext(JSON.parse(body).code, ctx);
        res.writeHead(200, cors); res.end(JSON.stringify({ ok: true, r: r === undefined ? null : r })); return;
      }
      const t0 = Date.now();
      const txt = String(ctx.__doPost({ postData: { contents: body } }));
      const action = (() => { try { return JSON.parse(body).action; } catch { return '?'; } })();
      console.log(`${new Date().toLocaleTimeString()} ${action} → ${txt.slice(0, 160)} (${Date.now() - t0} ms)`);
      res.writeHead(200, cors); res.end(txt);
    } catch (e) {
      console.error(e);
      res.writeHead(500, cors); res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
    }
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`Banco de pruebas del registro en http://127.0.0.1:${PORT}/exec`));
