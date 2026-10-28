/* global $, jsork, CasiaMatch */
'use strict';

const ORK = 'https://ork.amtgard.com/orkservice/Json/index.php';
const WAIVER_URL = 'https://form.jotform.com/kingdompolaris/amtgard-polaris-kingdom-waiver';
const RESET_MS = 5000;

const $id = id => document.getElementById(id);
const settings = () => JSON.parse(localStorage.getItem('casia.settings') || 'null');
// Officer login is kept on the device so the kiosk survives a closed tab; boot drops it once ORK says it expired.
const pm = () => JSON.parse(localStorage.getItem('casia.pm') || 'null');
const savePm = p => localStorage.setItem('casia.pm', JSON.stringify(p));

// ---------- helpers ----------

// Raw ORK call, for responses jsork reshapes or drops fields from (ClassId, attendance by date, UpdatePlayer).
function ork(call, request, method = 'GET') {
  return new Promise((resolve, reject) => {
    $.ajax({ url: ORK + '?request=' + (method === 'POST' ? call : ''), method, dataType: 'json', data: { call, request } })
      .done(resolve)
      .fail((x, status) => reject(new Error(`${call}: ${status}`)));
  });
}
const ok = d => d && (d.Status === 0 || d.Status === true || (d.Status && d.Status.Status === 0));
const errText = e => (e && ((e.Status && (e.Status.Detail || e.Status.Error)) || e.Detail || e.Error || e.message)) || String(e);
const msg = (id, text) => { $id(id).textContent = text || ''; };

function el(tag, text, attrs = {}) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  Object.assign(n, attrs);
  return n;
}

function show(sectionId) {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== sectionId;
  $id('btn-maint').hidden = sectionId !== 'kiosk';
  // About menu only before PM login, so players at the kiosk can't wander off.
  $id('about-menu').hidden = sectionId !== 'login';
}

function kioskStep(stepId) {
  for (const d of document.querySelectorAll('#kiosk > div')) d.hidden = d.id !== stepId;
  msg('kiosk-msg');
}

function addLog(type, player, detail = '') {
  const log = JSON.parse(localStorage.getItem('casia.log') || '[]');
  log.unshift({ at: new Date().toLocaleString(), type, persona: player && player.Persona, mundaneId: player && player.MundaneId, detail: String(detail) });
  // ponytail: capped at 2000 entries in localStorage; export to a file if a longer history is needed.
  localStorage.setItem('casia.log', JSON.stringify(log.slice(0, 2000)));
}

function renderConfigLabel() {
  const s = settings();
  document.body.className = 'mode-' + (s ? s.mode : 'park');
  $id('config-label').textContent = !s ? '' :
    `${s.mode === 'event' ? s.eventName : s.parkName || 'Park ' + s.parkId} · ${s.date} · ${s.credits} credit${s.credits > 1 ? 's' : ''}`;
}

const today = () => new Date().toLocaleDateString('en-CA');
const saveSettings = s => localStorage.setItem('casia.settings', JSON.stringify(s));
// Null if the lookup fails; the header then falls back to the park ID.
const parkName = id => ork('Park/GetParkShortInfo', { ParkId: id }).then(d => (d.ParkInfo || {}).ParkName || null, () => null);

// ---------- login & PM re-auth ----------

$id('login-form').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  msg('login-msg', 'Logging in…');
  try {
    const p = await jsork.login(f.user.value, f.pass.value);
    savePm({ Token: p.Token, MundaneId: p.MundaneId, UserName: p.UserName, Persona: p.Persona, KingdomId: p.KingdomId, ParkId: p.ParkId });
    f.reset();
    msg('login-msg');
    const auths = await ork('Authorization/GetAuthorizations', { MundaneId: p.MundaneId }).then(d => Object.values(d.Authorizations || {}), () => []);
    const parkId = CasiaMatch.officerPark(auths, p.ParkId);
    if (parkId) {
      saveSettings({ mode: 'park', parkId, parkName: await parkName(parkId), date: today(), credits: 1 });
      addLog('setup', null, `park ${parkId} ${today()} (park officer default)`);
      return startKiosk();
    }
    settings() ? startKiosk() : openSetup();
  } catch (err) {
    msg('login-msg', 'Login failed: ' + errText(err));
  }
};

function askPassword() {
  const d = $id('auth');
  const input = d.querySelector('input');
  input.value = '';
  d.returnValue = '';
  d.showModal();
  return new Promise(resolve => { d.onclose = () => resolve(d.returnValue === 'ok' ? input.value : null); });
}

// Re-checks the PM password before leaving the kiosk; keeps the existing token if the password is wrong.
async function confirmPm() {
  const pass = await askPassword();
  if (!pass) return false;
  const token = jsork.TOKEN;
  try {
    const p = await jsork.login(pm().UserName, pass);
    savePm({ ...pm(), Token: p.Token });
    return true;
  } catch (err) {
    jsork.TOKEN = token;
    alert('Password not accepted: ' + errText(err));
    return false;
  }
}

// ---------- setup ----------

const setupForm = $id('setup-form');

async function openSetup() {
  show('setup');
  const s = settings() || { mode: 'park', parkId: pm().ParkId, date: today(), credits: 1 };
  setupForm.mode.value = s.mode;
  setupForm.parkId.value = s.parkId || pm().ParkId;
  setupForm.date.value = s.date || today();
  setupForm.credits.value = s.credits || 1;
  document.body.className = 'mode-' + s.mode;
  msg('setup-msg', 'Loading kingdom events…');
  try {
    const data = await jsork.kingdom.getEvents(pm().KingdomId);
    const events = (data.Result || []).slice().sort((a, b) => a.Name.localeCompare(b.Name));
    setupForm.eventId.replaceChildren(el('option', '— choose —', { value: '' }),
      ...events.map(ev => el('option', ev.Name, { value: ev.EventId })));
    setupForm.eventId.value = s.eventId || '';
    await loadOccurrences(setupForm.detailId, setupForm.eventId.value, s.detailId);
    msg('setup-msg');
  } catch (err) {
    msg('setup-msg', 'Could not load events: ' + errText(err));
  }
}

// Fills a <select> with an event's calendar occurrences, newest first.
async function loadOccurrences(select, eventId, selectedId) {
  select.replaceChildren();
  if (!eventId) return [];
  const d = await ork('Event/GetEventDetails', { EventId: eventId });
  const details = (d.CalendarEventDetails || []).slice().sort((a, b) => b.EventStart.localeCompare(a.EventStart));
  select.append(...details.map(x => el('option', x.EventStart.slice(0, 10) + (x.EventEnd && x.EventEnd.slice(0, 10) !== x.EventStart.slice(0, 10) ? ' → ' + x.EventEnd.slice(0, 10) : ''),
    { value: x.EventCalendarDetailId })));
  if (selectedId && details.some(x => String(x.EventCalendarDetailId) === String(selectedId))) select.value = selectedId;
  return details;
}

for (const r of setupForm.mode) r.onchange = () => { document.body.className = 'mode-' + setupForm.mode.value; };
setupForm.eventId.onchange = async () => {
  const details = await loadOccurrences(setupForm.detailId, setupForm.eventId.value);
  if (details[0]) setupForm.date.value = details[0].EventStart.slice(0, 10);
};
setupForm.detailId.onchange = () => {
  setupForm.date.value = setupForm.detailId.selectedOptions[0].textContent.slice(0, 10);
};

setupForm.onsubmit = async e => {
  e.preventDefault();
  const f = setupForm;
  const mode = f.mode.value;
  if (mode === 'event' && !f.detailId.value) return msg('setup-msg', 'Choose an event and occurrence.');
  if (mode === 'park' && !f.parkId.value) return msg('setup-msg', 'Enter the park ID.');
  saveSettings({
    mode,
    parkId: Number(f.parkId.value),
    parkName: mode === 'park' ? await parkName(Number(f.parkId.value)) : null,
    eventId: Number(f.eventId.value) || null,
    eventName: f.eventId.value ? f.eventId.selectedOptions[0].textContent : null,
    detailId: Number(f.detailId.value) || null,
    date: f.date.value,
    credits: Number(f.credits.value),
  });
  addLog('setup', null, `${mode} ${f.eventId.value ? f.eventId.selectedOptions[0].textContent : 'park ' + f.parkId.value} ${f.date.value}`);
  startKiosk();
};

// ---------- kiosk ----------

let current = null;     // player record being signed in
let resetTimer = null;

function startKiosk() {
  renderConfigLabel();
  show('kiosk');
  resetKiosk();
}

function resetKiosk() {
  clearTimeout(resetTimer);
  current = null;
  $id('search-form').reset();
  $id('new-form').reset();
  $id('results').replaceChildren();
  $id('waiver-frame').removeAttribute('src');
  kioskStep('k-search');
  $id('search-form').term.focus();
}

function done(text, sub = '') {
  $id('done-text').textContent = text;
  $id('done-sub').textContent = sub;
  kioskStep('k-done');
  resetTimer = setTimeout(resetKiosk, RESET_MS);
}

// Wraps a kiosk action so any failure shows on screen instead of silently stalling.
const guard = fn => async (...args) => {
  try { await fn(...args); } catch (err) { msg('kiosk-msg', 'Something went wrong: ' + errText(err) + ' — please ask an officer.'); }
};

for (const b of document.querySelectorAll('#kiosk .cancel')) b.onclick = resetKiosk;

$id('search-form').onsubmit = guard(async e => {
  e.preventDefault();
  const term = e.target.term.value.trim();
  msg('kiosk-msg', 'Searching…');
  const results = await jsork.searchservice.searchPlayer(term);
  msg('kiosk-msg', results.length ? '' : 'No one found. Try another spelling, or tap "I\'m new".');
  $id('results').replaceChildren(...results.map(r => {
    const b = el('button', r.Persona || r.UserName);
    b.append(el('small', `${r.ParkName || ''} · ${r.KAbbr || ''}`));
    b.onclick = guard(() => pick(r.MundaneId));
    return el('li', null).appendChild(b).parentNode;
  }));
});

async function pick(mundaneId, isNew = false) {
  msg('kiosk-msg', 'Checking…');
  const p = current = { ...(await jsork.player.getInfo(mundaneId)), isNew };
  if (Number(p.Suspended) === 1) return done(`${p.Persona}, please see an officer.`, 'Your ORK record is suspended.');
  if (await alreadySignedIn(p)) return done(`${p.Persona}, you're already signed in.`);
  if (Number(p.Waivered) === 1) return showClasses(p);
  return checkWaiver(p, false);
}

async function attendanceRows(s = settings(), detailId = s.detailId, date = s.date) {
  if (s.mode === 'event') return (await jsork.event.getAttendance(s.eventId, detailId)) || [];
  const d = await ork('Report/AttendanceForDate', { ParkId: s.parkId, Date: date });
  return d.Attendance || [];
}

async function alreadySignedIn(p) {
  return (await attendanceRows()).some(a => Number(a.MundaneId) === Number(p.MundaneId));
}

// Asks waiver.php, which holds the Jotform key server-side, whether the player has a Polaris waiver.
async function findWaiver(p) {
  const r = await fetch('waiver.php', { method: 'POST', body: JSON.stringify({ token: jsork.TOKEN, persona: p.Persona, given: p.GivenName, surname: p.Surname }) });
  const d = await r.json().catch(() => ({ error: `waiver.php: HTTP ${r.status}` }));
  if (d.error) throw new Error(d.error);
  return d.found ? d : null;
}

// Looks the player up in the Jotform waivers; sets the ORK flag only for players in the PM's kingdom.
async function checkWaiver(p, afterForm) {
  msg('kiosk-msg', 'Looking up your waiver…');
  const found = await findWaiver(p);
  if (!found) {
    for (const w of document.querySelectorAll('#k-waiver .who')) w.textContent = p.Persona;
    if (!$id('waiver-frame').getAttribute('src')) $id('waiver-frame').src = WAIVER_URL;
    kioskStep('k-waiver');
    if (afterForm) msg('kiosk-msg', 'We can\'t see your waiver yet. Make sure you pressed Submit on the form, wait a few seconds, and try again.');
    return;
  }
  if (CasiaMatch.sameKingdom(p, pm().KingdomId)) {
    const res = await ork('Player/UpdatePlayer', { Token: jsork.TOKEN, MundaneId: p.MundaneId, Active: Number(p.Active) ? 1 : 0, Waivered: 1 }, 'POST');
    if (!ok(res)) throw res;
    addLog('waiver-set', p, 'jotform ' + found.id);
  } else {
    addLog('waiver-found', p, `jotform ${found.id}; kingdom ${p.KingdomId}, ORK flag not changed`);
  }
  return showClasses(p);
}

$id('btn-waiver-done').onclick = guard(() => checkWaiver(current, true));

const playerClasses = async mundaneId => {
  const d = await ork('Player/GetPlayerClasses', { MundaneId: mundaneId });
  return Array.isArray(d.Classes) ? d.Classes : Object.values(d.Classes || {});
};

// Adds one attendance row for the current setup (park day or event occurrence).
function addAttendance(p, classId, credits, s = settings()) {
  return s.mode === 'event'
    ? jsork.event.addAttendance(p.MundaneId, p.Persona, classId, credits, s.date, '', s.detailId)
    : jsork.addParkAttendance(p.MundaneId, p.Persona, classId, s.date, credits, '', s.parkId, 0);
}

async function showClasses(p) {
  const classes = (await playerClasses(p.MundaneId))
    .map(c => ({ ...c, total: (Number(c.Credits) || 0) + (Number(c.Reconciled) || 0) }));
  for (const w of document.querySelectorAll('#k-class .who')) w.textContent = p.Persona;
  $id('classes').replaceChildren(...classes.map(c => {
    const b = el('button', c.ClassName);
    b.append(el('small', `Level ${jsork._priv.levelForCredits(c.total)} · ${c.total} credits`));
    b.onclick = guard(() => submit(p, c));
    return el('li', null).appendChild(b).parentNode;
  }));
  kioskStep('k-class');
}

async function submit(p, c) {
  const s = settings();
  for (const b of $id('classes').querySelectorAll('button')) b.disabled = true;
  msg('kiosk-msg', 'Signing you in…');
  await addAttendance(p, c.ClassId, s.credits, s);
  addLog('sign-in', p, `${c.ClassName} +${s.credits}`);
  const before = jsork._priv.levelForCredits(c.total);
  const after = jsork._priv.levelForCredits(c.total + s.credits);
  done(`Welcome, ${p.Persona}!`,
    (after > before ? `Level up! You're now a level ${after} ${c.ClassName}. ` : `${c.ClassName} · ${c.total + s.credits} credits. `) +
    (p.isNew ? `Set your ORK password with "Forgot password" at ork.amtgard.com using ${p.Email || 'your email'}.` : ''));
}

// ---------- new player ----------

$id('btn-new').onclick = () => kioskStep('k-new');

$id('new-form').onsubmit = guard(async e => {
  e.preventDefault();
  const f = e.target;
  f.querySelector('button').disabled = true;
  try {
    msg('kiosk-msg', 'Creating your ORK account…');
    // Always created in the PM's own park, so the new player is in the PM's kingdom.
    const res = await jsork.park.createPlayer(pm().ParkId, f.userName.value.trim(), f.given.value.trim(), f.surname.value.trim(),
      f.persona.value.trim(), f.email.value.trim(), false);
    if (!ok(res)) throw res;
    let id = Number(res.Detail);
    if (!id) {
      const found = await jsork.searchservice.searchPlayer(f.persona.value.trim());
      id = (found.find(x => x.UserName === f.userName.value.trim()) || {}).MundaneId;
    }
    if (!id) throw new Error('account created but not found yet — search for your name');
    addLog('player-created', { MundaneId: id, Persona: f.persona.value.trim() }, f.email.value.trim());
    await pick(id, true);
  } finally {
    f.querySelector('button').disabled = false;
  }
});

// ---------- maintenance ----------

$id('btn-maint').onclick = async () => { if (await confirmPm()) openMaint(); };
$id('btn-setup').onclick = openSetup;
$id('btn-kiosk').onclick = startKiosk;
$id('btn-logout').onclick = () => { localStorage.removeItem('casia.pm'); jsork.logout(); $id('config-label').textContent = ''; show('login'); };

async function openMaint() {
  const s = settings();
  show('maint');
  msg('maint-msg');
  $id('m-date').value = s.date;
  if (s.mode === 'event') await loadOccurrences($id('m-detail'), s.eventId, s.detailId);
  renderLog();
  await renderHistory();
}

$id('m-detail').onchange = () => renderHistory();
$id('m-date').onchange = () => renderHistory();

async function renderHistory() {
  const s = settings();
  $id('m-rows').replaceChildren();
  try {
    const rows = await attendanceRows(s, Number($id('m-detail').value) || s.detailId, $id('m-date').value || s.date);
    $id('m-rows').replaceChildren(...rows.map(a => {
      const tr = el('tr');
      for (const v of [a.Persona, a.ClassName, a.Credits, a.Date, a.EnteredBy || a.EnteredById || '']) tr.append(el('td', v));
      const rm = el('button', 'Remove');
      rm.onclick = async () => {
        if (!confirm(`Remove ${a.Persona} (${a.ClassName}, ${a.Credits}) from ORK attendance?`)) return;
        try {
          await jsork.removeParkAttendance(a.AttendanceId);
          addLog('attendance-removed', a, `${a.AttendanceId} ${a.ClassName} ${a.Credits} ${a.Date}`);
          renderLog();
          await renderHistory();
        } catch (err) { msg('maint-msg', 'Remove failed: ' + errText(err)); }
      };
      tr.append(el('td').appendChild(rm).parentNode);
      return tr;
    }));
    msg('maint-msg', rows.length ? '' : 'No attendance recorded.');
  } catch (err) { msg('maint-msg', 'Could not load attendance: ' + errText(err)); }
}

// ---------- bulk add ----------

let bulk = [];          // rows being edited: { line, results, mundaneId, classId, credits, status }
let classList = [];     // { ClassId, ClassName }, the same for every player

$id('b-file').onchange = async () => {
  const file = $id('b-file').files[0];
  if (file) $id('b-text').value = await file.text();
};

$id('btn-bulk-check').onclick = async () => {
  const lines = CasiaMatch.parseBulk($id('b-text').value);
  if (!lines.length) return msg('bulk-msg', 'Enter at least one "Persona,Class" line.');
  const btn = $id('btn-bulk-check');
  btn.disabled = true;
  try {
    if (!classList.length) classList = (await playerClasses(pm().MundaneId)).map(c => ({ ClassId: c.ClassId, ClassName: c.ClassName }));
    bulk = [];
    for (const [i, l] of lines.entries()) {
      msg('bulk-msg', `Looking up ${i + 1} of ${lines.length}…`);
      const results = l.persona.length >= 2 ? await jsork.searchservice.searchPlayer(l.persona) : [];
      bulk.push({
        line: l, results,
        mundaneId: String((CasiaMatch.exactPlayer(results, l.persona) || {}).MundaneId || ''),
        classId: String((CasiaMatch.findClass(classList, l.className) || {}).ClassId || ''),
        credits: l.credits || settings().credits,
        status: '',
      });
    }
    msg('bulk-msg', 'Check each row, fix any blanks, then Add all.');
    renderBulk();
  } catch (err) {
    msg('bulk-msg', 'Lookup failed: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};

function renderBulk() {
  $id('b-table').hidden = $id('btn-bulk-submit').hidden = !bulk.length;
  $id('b-rows').replaceChildren(...bulk.map((b, i) => {
    const who = el('select');
    who.append(el('option', b.results.length ? `— choose "${b.line.persona}" —` : `"${b.line.persona}" not found`, { value: '' }),
      ...b.results.map(r => el('option', `${r.Persona} · ${r.ParkName || ''} ${r.KAbbr || ''}${Number(r.Waivered) === 1 ? '' : ' · NO WAIVER'}`,
        { value: String(r.MundaneId) })));
    who.value = b.mundaneId;
    who.onchange = () => { b.mundaneId = who.value; };
    const cls = el('select');
    cls.append(el('option', b.line.className ? `— "${b.line.className}"? —` : '— class —', { value: '' }),
      ...classList.map(c => el('option', c.ClassName, { value: String(c.ClassId) })));
    cls.value = b.classId;
    cls.onchange = () => { b.classId = cls.value; };
    const cr = el('input', null, { type: 'number', min: 1, max: 10, value: b.credits });
    cr.onchange = () => { b.credits = Number(cr.value); };
    const rm = el('button', '✕', { className: 'secondary', title: 'Drop this row' });
    rm.onclick = () => { bulk.splice(i, 1); renderBulk(); };
    const tr = el('tr');
    for (const c of [who, cls, cr]) tr.append(el('td').appendChild(c).parentNode);
    tr.append(el('td', b.status), el('td').appendChild(rm).parentNode);
    return tr;
  }));
}

$id('btn-bulk-submit').onclick = async () => {
  const todo = bulk.filter(b => b.status !== 'Added');
  if (todo.some(b => !b.mundaneId || !b.classId || !(b.credits > 0))) return msg('bulk-msg', 'Every row needs a player, a class and credits. Drop rows you don\'t want.');
  const btn = $id('btn-bulk-submit');
  btn.disabled = true;
  try {
    const already = new Set((await attendanceRows()).map(a => String(a.MundaneId)));
    for (const b of todo) {
      const p = b.results.find(r => String(r.MundaneId) === b.mundaneId);
      const c = classList.find(x => String(x.ClassId) === b.classId);
      if (already.has(b.mundaneId)) b.status = 'Already signed in';
      else {
        try {
          await addAttendance(p, c.ClassId, b.credits);
          already.add(b.mundaneId);
          addLog('bulk-add', p, `${c.ClassName} +${b.credits}`);
          b.status = 'Added';
        } catch (err) { b.status = 'Failed: ' + errText(err); }
      }
      renderBulk();
    }
    msg('bulk-msg', `${bulk.filter(b => b.status === 'Added').length} of ${bulk.length} added.`);
    renderLog();
    await renderHistory();
  } catch (err) {
    msg('bulk-msg', 'Bulk add failed: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};

function renderLog() {
  const log = JSON.parse(localStorage.getItem('casia.log') || '[]').slice(0, 200);
  $id('m-log').replaceChildren(...log.map(l => {
    const tr = el('tr');
    for (const v of [l.at, l.type, l.persona || '', l.detail]) tr.append(el('td', v));
    return tr;
  }));
}

// ---------- boot ----------

// The test site writes to the real ORK too, so make it impossible to mistake for production.
if (location.hostname.startsWith('test.')) {
  document.querySelector('header').classList.add('test-site');
  document.title = 'TEST · ' + document.title;
}

(async function boot() {
  const p = pm();
  if (!p) return show('login');
  // WhoAmI only returns a UserId for a live session. If ORK can't be reached, keep the login and carry on.
  const me = await ork('Authorization/WhoAmI', { Token: p.Token }).catch(() => null);
  if (me && Number(me.UserId) !== Number(p.MundaneId)) {
    localStorage.removeItem('casia.pm');
    show('login');
    return msg('login-msg', 'Your ORK login has expired. Please log in again.');
  }
  jsork.TOKEN = p.Token;
  settings() ? startKiosk() : openSetup();
})();
