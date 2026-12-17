/* global $, jsork, CasiaMatch */
'use strict';

const VERSION = '1.6'; // bump on each release
for (const v of document.querySelectorAll('.app-version')) v.textContent = VERSION;
const ORK = 'https://ork.amtgard.com/orkservice/Json/index.php';
const WAIVER_URL = 'https://form.jotform.com/kingdompolaris/amtgard-polaris-kingdom-waiver';
const RESET_MS = 3000;
const READ_MS = 5000; // for messages with instructions to read
const NOTE_MS = 60000; // a new player's login details: shown with a Done button, long enough to write down

// For new players with no email. Random per player, since a shared default would be public in this repo.
// 4 letters + 4 digits, without look-alikes (0/O, 1/l/i), so it reads off the screen.
const pick4 = set => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => set[n % set.length]).join('');
const newPassword = () => pick4('abcdefghjkmnpqrstuvwxyz') + pick4('23456789');

// jsork sets this only on login; a reopened tab skips login, and without it a stalled request never fails.
$.ajaxSetup({ timeout: 20000 });

jsork.CLIENT = 'CASIA/1.0'; // how the ORK admins see this app in their usage stats; the secret key stays server-side

const $id = id => document.getElementById(id);
const settings = () => JSON.parse(localStorage.getItem('casia.settings') || 'null');
// Officer login is kept on the device so the kiosk survives a closed tab; boot drops it once ORK says it expired.
const pm = () => JSON.parse(localStorage.getItem('casia.pm') || 'null');
const savePm = p => localStorage.setItem('casia.pm', JSON.stringify(p));
// Offline mode (Setup): the kiosk runs from casia.offlineData, downloaded at Save, and keeps sign-ins in casia.queue until
// Maintenance loads them into Bulk add. The queue is kept apart from settings and login, which a new login replaces.
const offline = () => !!(settings() || {}).offline;
const offlineData = () => JSON.parse(localStorage.getItem('casia.offlineData') || 'null');
const queue = () => JSON.parse(localStorage.getItem('casia.queue') || '[]');
const saveQueue = q => localStorage.setItem('casia.queue', JSON.stringify(q));

// Once a user has over 6 ORK sessions, a login ends all their other sessions with the same Client label, so a shared
// 'CASIA/1.0' logged out the other kiosks. A label per device only clears this device's old sessions (password re-checks).
function orkLogin(user, pass) {
  let id = localStorage.getItem('casia.deviceId');
  if (!id) localStorage.setItem('casia.deviceId', id = crypto.randomUUID().slice(0, 8));
  jsork.CLIENT = 'CASIA/1.0 #' + id;
  try { return jsork.login(user, pass); } finally { jsork.CLIENT = 'CASIA/1.0'; } // jsork.login sends the label synchronously
}

// ---------- helpers ----------

// Raw ORK call, for responses jsork reshapes or drops fields from (ClassId, attendance by date, UpdatePlayer).
function ork(call, request, method = 'GET') {
  return new Promise((resolve, reject) => {
    $.ajax({ url: ORK + '?request=' + (method === 'POST' ? call : ''), method, dataType: 'json', data: { call, request } })
      .done(resolve)
      .fail((x, status) => reject(new Error(`${call}: ${status}`)));
  });
}
// ORK requires tokens in the POST body, never the URL. jsork does this itself; this hook covers ork()'s GET calls.
$.ajaxPrefilter(s => {
  if (s.url.startsWith(ORK) && s.type.toUpperCase() === 'GET' && CasiaMatch.carriesSecret(s.data)) s.type = 'POST';
});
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
  // Offline there'd be no logging back in, and the kiosk would be stuck.
  $id('logout-item').hidden = !pm() || offline();
  // No About menu on the kiosk, so players can't wander off.
  $id('about-menu').hidden = sectionId === 'kiosk';
}

function kioskStep(stepId) {
  for (const d of document.querySelectorAll('#kiosk > div')) d.hidden = d.id !== stepId;
  msg('kiosk-msg');
}

function addLog(type, player, detail = '') {
  const entry = { at: new Date().toLocaleString(), type, persona: player && player.Persona, mundaneId: player && player.MundaneId, detail: String(detail) };
  const log = JSON.parse(localStorage.getItem('casia.log') || '[]');
  log.unshift(entry);
  // ponytail: capped at 2000 entries in localStorage; the shared server log (log.php) keeps the full history.
  localStorage.setItem('casia.log', JSON.stringify(log.slice(0, 2000)));
  const pending = JSON.parse(localStorage.getItem('casia.pending') || '[]');
  pending.push({ ...entry, officer: pm() && pm().Persona, device: deviceName() });
  localStorage.setItem('casia.pending', JSON.stringify(pending.slice(-2000)));
  flushLog();
}

// The name set in Setup, else "Chrome on Windows · 3F9A": the random tag, kept on the device, tells apart two of the same kind.
// Kept apart from casia.settings because a park officer's login replaces those.
function deviceName() {
  const named = localStorage.getItem('casia.deviceName');
  if (named) return named;
  let tag = localStorage.getItem('casia.device');
  if (!tag) localStorage.setItem('casia.device', tag = Math.random().toString(16).slice(2, 6).toUpperCase());
  return `${CasiaMatch.deviceLabel(navigator.userAgent)} · ${tag}`;
}

// Sends this device's unsent entries to the shared server log; anything not accepted stays queued for the next try.
let flushing = false;
async function flushLog() {
  const queued = () => JSON.parse(localStorage.getItem('casia.pending') || '[]');
  const batch = queued().slice(0, 200);
  if (flushing || !pm() || !batch.length) return;
  flushing = true;
  let sent = false;
  try {
    const r = await fetch('log.php', { method: 'POST', body: JSON.stringify({ token: pm().Token, officer: pm().Persona, entries: batch }) });
    if (r.ok) {
      localStorage.setItem('casia.pending', JSON.stringify(queued().slice(batch.length)));
      sent = true;
    }
  } catch { /* offline: retried on the next entry or page load */ }
  flushing = false;
  if (sent) flushLog(); // more may have queued meanwhile
}

const configText = s => `${s.mode === 'event' ? s.eventName : s.parkName || 'Park ' + s.parkId} · ${s.date} · ${s.credits} credit${s.credits > 1 ? 's' : ''}`;

function renderConfigLabel() {
  const s = settings();
  document.body.className = 'mode-' + (s ? s.mode : 'park');
  $id('config-label').textContent = s ? configText(s) + (s.offline ? ` · OFFLINE · ${queue().length} saved` : '') : '';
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
    const p = await orkLogin(f.user.value, f.pass.value);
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
    resume();
  } catch (err) {
    msg('login-msg', 'Login failed: ' + errText(err));
  }
};

function askPassword() {
  const d = $id('auth');
  const input = d.querySelector('input');
  input.value = '';
  $id('auth-label').textContent = `Officer password for ${pm().Persona}`;
  d.querySelector('[value=logout]').hidden = offline();
  d.returnValue = '';
  d.showModal();
  return new Promise(resolve => { d.onclose = () => {
    // Lets another officer sign in on this device; anyone at the kiosk can reach it, hence the confirm.
    if (d.returnValue === 'logout' && confirm(`Log ${pm().Persona} out of CASIA?`)) $id('btn-logout').click();
    resolve(d.returnValue === 'ok' ? input.value : null);
  }; });
}

// Re-checks the PM password before leaving the kiosk; keeps the existing token if the password is wrong.
async function confirmPm() {
  const pass = await askPassword();
  if (!pass) return false;
  const token = jsork.TOKEN;
  try {
    const p = await orkLogin(pm().UserName, pass);
    savePm({ ...pm(), Token: p.Token });
    return true;
  } catch (err) {
    jsork.TOKEN = token;
    alert((offline() ? 'Leaving the kiosk needs internet, because the ORK checks the password. ' : '') + 'Password not accepted: ' + errText(err));
    return false;
  }
}

// ---------- setup ----------

const setupForm = $id('setup-form');
let setupDirty = false; // edited since Setup opened or was saved
setupForm.oninput = () => { setupDirty = true; msg('setup-msg'); };
// Maintenance and Kiosk need a saved setup; Awards does not.
const enableSetupTabs = () => { for (const b of document.querySelectorAll('#setup .screens button:not([aria-current]):not([data-screen=awards])')) b.disabled = !settings(); };

async function openSetup() {
  show('setup');
  setupDirty = false;
  enableSetupTabs();
  const s = settings() || { mode: 'park', parkId: pm().ParkId, date: today(), credits: 1 };
  setupForm.mode.value = s.mode;
  setupForm.date.value = s.date || today();
  setupForm.addDate.value = today();
  setupForm.credits.value = s.credits || 1;
  setupForm.deviceName.value = localStorage.getItem('casia.deviceName') || '';
  setupForm.waiverBypass.checked = !!s.waiverBypass;
  setupForm.offline.checked = !!s.offline;
  document.body.className = 'mode-' + s.mode;
  msg('setup-msg', 'Loading kingdom parks and events…');
  try {
    await loadParks(s.parkId || pm().ParkId, s.parkName);
    await loadEvents(s.eventId, s.eventName);
    await loadOccurrences(setupForm.detailId, setupForm.eventId.value, s.detailId);
    await loadCasiaEvents();
    msg('setup-msg', s.offline && offlineData() ? `Offline players downloaded ${offlineData().at}. Save again to refresh them.` : '');
  } catch (err) {
    msg('setup-msg', 'Could not load parks/events: ' + errText(err));
  }
}

// Active parks in the officer's kingdom, by name; keeps a saved park that isn't in the list (closed, or another kingdom).
const kingdomParks = async () => (await jsork.kingdom.getParks(pm().KingdomId))
  .filter(p => p.Active === 'Active').sort((a, b) => a.Name.localeCompare(b.Name));

async function loadParks(selectedId, selectedName) {
  const parks = await kingdomParks();
  const opts = parks.map(p => el('option', p.Name, { value: p.ParkId }));
  if (selectedId && !parks.some(p => String(p.ParkId) === String(selectedId))) {
    opts.unshift(el('option', selectedName || 'Park ' + selectedId, { value: selectedId }));
  }
  setupForm.parkId.replaceChildren(el('option', '— choose —', { value: '' }), ...opts);
  setupForm.parkId.value = selectedId || '';
  // New events are run by the kingdom or by one of these parks; default to the park above.
  setupForm.newHost.replaceChildren(el('option', 'The kingdom', { value: '0' }), ...opts.map(o => o.cloneNode(true)));
  setupForm.newHost.value = selectedId || '0';
}

// The kingdom's events by name; keeps the selected one even if ORK's list doesn't show it yet (just created).
async function loadEvents(selectedId, selectedName) {
  const data = await jsork.kingdom.getEvents(pm().KingdomId);
  const events = (data.Result || []).slice().sort((a, b) => a.Name.localeCompare(b.Name));
  const opts = events.map(ev => el('option', ev.Name, { value: ev.EventId }));
  if (selectedId && !events.some(ev => String(ev.EventId) === String(selectedId))) {
    opts.unshift(el('option', selectedName || 'Event ' + selectedId, { value: selectedId }));
  }
  setupForm.eventId.replaceChildren(el('option', '— choose —', { value: '' }), ...opts);
  setupForm.eventId.value = selectedId || '';
}

// ORK create calls return the new record's id in Detail.
const newId = d => Number(d.Detail ?? (d.Status && d.Status.Detail)) || 0;
const orkDateTime = v => v.replace('T', ' ') + ':00'; // datetime-local → ORK "YYYY-MM-DD HH:MM:SS"

// Creates the event (run by the kingdom or the chosen park), then its one occurrence, and selects both. ORK checks the create grant.
$id('btn-new-event').onclick = async () => {
  const f = setupForm;
  const name = f.newName.value.trim(), hostPark = Number(f.newHost.value), start = f.newStart.value, end = f.newEnd.value || start;
  if (!name || !start) return msg('setup-msg', 'Give the new event a name and a start.');
  if (end < start) return msg('setup-msg', 'The new event ends before it starts.');
  const btn = $id('btn-new-event');
  btn.disabled = true;
  msg('setup-msg', 'Creating the event in the ORK…');
  try {
    const ev = await ork('Event/CreateEvent', { Token: jsork.TOKEN, KingdomId: pm().KingdomId, ParkId: hostPark, Name: name }, 'POST');
    const eventId = ok(ev) && newId(ev);
    if (!eventId) throw ev;
    // Recorded before the occurrence, so an event left without dates can still be deleted here.
    const recorded = await eventApi({ action: 'created', eventId }).then(() => true, () => false);
    if (recorded) casiaEvents.add(eventId);
    const det = await ork('Event/CreateEventDetails', { Token: jsork.TOKEN, EventId: eventId, Current: 1, AtParkId: hostPark,
      EventStart: orkDateTime(start), EventEnd: orkDateTime(end), Description: '' }, 'POST');
    if (!ok(det)) throw new Error(`event ${eventId} was created, but not its dates (${errText(det)}). Add them in the ORK.`);
    addLog('event-created', null, `${name} (event ${eventId}, ${start.slice(0, 10)}${end.slice(0, 10) !== start.slice(0, 10) ? ' → ' + end.slice(0, 10) : ''})`);
    await loadEvents(eventId, name);
    await loadOccurrences(f.detailId, eventId, newId(det));
    f.date.value = start.slice(0, 10);
    f.newName.value = f.newStart.value = f.newEnd.value = '';
    $id('new-event').open = false;
    showDeleteEvent();
    msg('setup-msg', `Created "${name}". Check the date and credits, then Save.` + (recorded ? '' : ' CASIA could not record it, so it can only be deleted in the ORK.'));
  } catch (err) {
    msg('setup-msg', 'Could not create the event: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};
// Adds a date to the chosen event (a weekly event's next night) with its latest occurrence's times and place, and
// selects it. If the event already has that date, it just selects it. ORK checks the officer's create grant.
$id('btn-add-date').onclick = async () => {
  const f = setupForm, eventId = Number(f.eventId.value), date = f.addDate.value;
  if (!eventId || !date) return msg('setup-msg', 'Choose an event and the date to add.');
  const name = f.eventId.selectedOptions[0].textContent;
  const btn = $id('btn-add-date');
  btn.disabled = true;
  msg('setup-msg', 'Adding the date in the ORK…');
  try {
    const details = await loadOccurrences(f.detailId, eventId); // fresh, newest first
    const same = details.find(x => x.EventStart.slice(0, 10) === date);
    let detailId = same && same.EventCalendarDetailId;
    if (!same) {
      const latest = details[0];
      const det = await ork('Event/CreateEventDetails', { Token: jsork.TOKEN, EventId: eventId, Current: 1,
        ...CasiaMatch.occurrenceOn(date, latest) }, 'POST');
      detailId = ok(det) && newId(det);
      if (!detailId) throw det;
      addLog('event-date-added', null, `${name} (event ${eventId}, ${date})`);
      await loadOccurrences(f.detailId, eventId);
    }
    f.detailId.value = detailId;
    f.date.value = date;
    setupDirty = true;
    $id('add-date').open = false;
    msg('setup-msg', (same ? `"${name}" already has ${date}, so it's selected.` : `Added ${date} to "${name}".`) + ' Check the credits, then Save.');
  } catch (err) {
    msg('setup-msg', 'Could not add the date: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};
// Enter in the new-event name creates the event instead of saving Setup.
setupForm.newName.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $id('btn-new-event').click(); } };

// ---------- deleting events this site created (event.php) ----------

let casiaEvents = new Set();

async function eventApi(body) {
  const r = await fetch('event.php', { method: 'POST', body: JSON.stringify({ token: pm().Token, ...body }) });
  const d = await r.json().catch(() => ({ error: `event.php: HTTP ${r.status}` }));
  if (d.error) throw new Error(d.error);
  return d;
}

const showDeleteEvent = () => { $id('btn-del-event').hidden = !casiaEvents.has(Number(setupForm.eventId.value)); };

// If this can't load, the button stays hidden; Setup still works without it.
async function loadCasiaEvents() {
  casiaEvents = await eventApi({ action: 'list' }).then(d => new Set(d.events), () => new Set());
  showDeleteEvent();
}

$id('btn-del-event').onclick = async () => {
  const eventId = Number(setupForm.eventId.value);
  const name = setupForm.eventId.selectedOptions[0].textContent;
  const btn = $id('btn-del-event');
  btn.disabled = true;
  msg('setup-msg', 'Checking the event for sign-ins…');
  try {
    const { warning } = await eventApi({ action: 'check', eventId });
    if (warning) return msg('setup-msg', warning);
    msg('setup-msg');
    if (!confirm(`Delete "${name}" and its occurrence from the ORK? This can't be undone, and unsaved Setup changes will be lost.`)) return;
    msg('setup-msg', 'Deleting the event…');
    await eventApi({ action: 'delete', eventId });
    addLog('event-deleted', null, `${name} (event ${eventId})`);
    // A saved setup for this event would credit sign-ins to nothing.
    const s = settings();
    const wasSaved = s && Number(s.eventId) === eventId;
    if (wasSaved) { localStorage.removeItem('casia.settings'); renderConfigLabel(); }
    await openSetup();
    msg('setup-msg', `Deleted "${name}".` + (wasSaved ? ' It was the saved setup, so choose a new one.' : ''));
  } catch (err) {
    msg('setup-msg', 'Could not delete the event: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};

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

for (const r of setupForm.mode) r.onchange = () => {
  document.body.className = 'mode-' + setupForm.mode.value;
  if (setupForm.mode.value === 'park') setupForm.date.value = today();
};
setupForm.eventId.onchange = async () => {
  showDeleteEvent();
  const details = await loadOccurrences(setupForm.detailId, setupForm.eventId.value);
  if (details[0]) setupForm.date.value = details[0].EventStart.slice(0, 10);
};
setupForm.detailId.onchange = () => {
  setupForm.date.value = setupForm.detailId.selectedOptions[0].textContent.slice(0, 10);
};

setupForm.waiverBypass.onchange = e => {
  if (e.target.checked && !confirm('Are you sure? The kiosk will stop looking up Jotform waivers and will sign in players who have no ORK waiver flag (each one is noted in the log).')) e.target.checked = false;
};

setupForm.onsubmit = async e => {
  e.preventDefault();
  const f = setupForm;
  const mode = f.mode.value;
  if (mode === 'event' && !f.detailId.value) return msg('setup-msg', 'Choose an event and occurrence.');
  if (mode === 'park' && !f.parkId.value) return msg('setup-msg', 'Choose the park.');
  let players = 0;
  if (f.offline.checked) {
    msg('setup-msg', 'Downloading players for offline use. This can take a minute…');
    try { players = await downloadOffline(mode, Number(f.parkId.value), f.waiverBypass.checked); } catch (err) {
      return msg('setup-msg', 'Offline download failed, so nothing was saved: ' + errText(err));
    }
  } else if (offline()) leaveOffline();
  localStorage.setItem('casia.deviceName', f.deviceName.value.trim());
  saveSettings({
    mode,
    parkId: Number(f.parkId.value),
    parkName: mode === 'park' ? await parkName(Number(f.parkId.value)) : null,
    eventId: Number(f.eventId.value) || null,
    eventName: f.eventId.value ? f.eventId.selectedOptions[0].textContent : null,
    detailId: Number(f.detailId.value) || null,
    date: f.date.value,
    credits: Number(f.credits.value),
    waiverBypass: f.waiverBypass.checked,
    offline: f.offline.checked,
  });
  setupDirty = false;
  addLog('setup', null, `${mode} ${f.eventId.value ? f.eventId.selectedOptions[0].textContent : 'park ' + f.parkId.value} ${f.date.value}` +
    (f.waiverBypass.checked ? '; Jotform waiver check bypassed' : '') + (f.offline.checked ? `; offline mode, ${players} players downloaded` : ''));
  renderConfigLabel();
  enableSetupTabs();
  msg('setup-msg', f.offline.checked ? `Saved. Ready offline with ${players} players. Test it: turn off Wi-Fi and reopen this page.` : 'Saved.');
};

// Offline mode's download, while there is internet: the kingdom's players with persona, park and waiver status (no legal
// names: those go to waiver.php for the check and aren't kept), the classes and parks, and the app's own files for sw.js.
// Returns how many players.
async function downloadOffline(mode, parkId, waiverBypass) {
  const roster = async (Type, Id) => {
    const d = await ork('Report/GetPlayerRoster', { Token: jsork.TOKEN, Type, Id }, 'POST');
    if (!ok(d)) throw d;
    return d.Roster || [];
  };
  const players = (await roster('Kingdom', pm().KingdomId)).filter(r => r.Persona);
  // The ORK gives a park officer legal names only for their own park, and the waiver check needs them.
  if (mode === 'park') {
    const local = new Map((await roster('Park', parkId)).map(r => [String(r.MundaneId), r]));
    for (const r of players) if (!r.Surname && local.has(String(r.MundaneId))) Object.assign(r, { GivenName: local.get(String(r.MundaneId)).GivenName, Surname: local.get(String(r.MundaneId)).Surname });
  }
  let found = {};
  if (!waiverBypass) { // the bypass is for when Jotform is down
    const r = await fetch('waiver.php', { method: 'POST', body: JSON.stringify({ token: jsork.TOKEN, players: players.filter(p => Number(p.Waivered) !== 1)
      .map(p => ({ mundaneId: p.MundaneId, persona: p.Persona, given: p.GivenName, surname: p.Surname })) }) });
    const d = await r.json().catch(() => ({ error: `waiver.php: HTTP ${r.status}` }));
    if (d.error) throw new Error(d.error);
    found = d.found;
  }
  localStorage.setItem('casia.offlineData', JSON.stringify({
    at: new Date().toLocaleString(),
    classes: await allClasses(),
    parks: (await kingdomParks()).map(p => ({ ParkId: p.ParkId, Name: p.Name })),
    players: players.map(p => ({ MundaneId: Number(p.MundaneId), Persona: p.Persona, ParkName: p.ParkName, KAbbr: p.KingdomName, KingdomId: p.KingdomId,
      Waivered: Number(p.Waivered), Suspended: Number(p.Suspended), waiver: found[p.MundaneId] || '' })),
  }));
  await navigator.serviceWorker.register('sw.js');
  await caches.delete('casia-offline');
  await (await caches.open('casia-offline')).addAll(['./',
    ...Array.from(document.querySelectorAll('script[src], link[rel=stylesheet]'), n => n.getAttribute('src') || n.getAttribute('href'))]);
  await navigator.storage.persist?.(); // asks the browser not to clear this site's storage when space runs low
  return players.length;
}

// Offline mode off: drops the download and the saved app files. Sign-ins not yet loaded stay in the queue.
function leaveOffline() {
  localStorage.removeItem('casia.offlineData');
  caches.delete('casia-offline').catch(() => {});
  navigator.serviceWorker?.getRegistrations().then(rs => rs.forEach(r => r.unregister()), () => {});
}

// ---------- kiosk ----------

let current = null;     // player record being signed in
let resetTimer = null;

function startKiosk() {
  renderConfigLabel();
  show('kiosk');
  resetKiosk();
}

// After login or a reopened tab: a park day saved on an earlier day would credit that old date, so move it to today and confirm in Setup.
function resume() {
  const s = settings();
  if (s && s.mode === 'park' && s.date !== today()) {
    saveSettings({ ...s, date: today() });
    if (!s.offline) return openSetup(); // offline, Setup can't load its lists; each offline park sign-in is dated the day it's made
  }
  s ? startKiosk() : openSetup();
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

function done(text, sub = '', ms = RESET_MS) {
  $id('done-text').textContent = text;
  $id('done-sub').textContent = sub;
  $id('done-ok').hidden = ms < NOTE_MS;
  kioskStep('k-done');
  resetTimer = setTimeout(resetKiosk, ms);
}

// Wraps a kiosk action so any failure shows on screen instead of silently stalling.
const guard = fn => async (...args) => {
  try { await fn(...args); } catch (err) {
    msg('kiosk-msg', 'Something went wrong: ' + errText(err) + ' — please ask an officer.');
    $id('kiosk-msg').scrollIntoView({ block: 'nearest' }); // it's below the step, off-screen on a phone
  }
};

for (const b of document.querySelectorAll('#kiosk .cancel')) b.onclick = resetKiosk;

$id('search-form').onsubmit = guard(async e => {
  e.preventDefault();
  clearTimeout(searchTimer);
  const term = e.target.term.value.trim();
  msg('kiosk-msg', 'Searching…');
  const results = offline() ? CasiaMatch.searchOffline(offlineData().players, term) : await jsork.searchservice.searchPlayer(term);
  if (e.target.term.value.trim() !== term) return; // a newer search is on its way
  // Only on Enter/Search (type-ahead has no submitter), so "Kis" can't grab that player while someone types "Kismit".
  const exact = e.submitter && CasiaMatch.exactPlayer(results, term);
  if (exact) return pick(exact.MundaneId);
  msg('kiosk-msg', results.length ? '' : `No one found. Try another spelling, or tap ${offline() ? '"Sign in as" or ' : ''}"I'm new".`);
  $id('results').replaceChildren(...results.map(r => playerChoice(r, guard(e => pickResult(e.currentTarget, r)))),
    // Offline only the officer's kingdom is downloaded, so a visitor signs in by name and the officer finds them at upload.
    ...(offline() ? [choice(`Sign in as "${term}"`, 'Not in this list: an officer finds you in the ORK later', guard(() => pick(0, '', { MundaneId: 0, Persona: term })))] : []));
});

// The lookup takes a few seconds and "Checking…" is off-screen on a phone, so the tapped name says it, and the others wait.
async function pickResult(b, r) {
  const small = b.querySelector('small'), was = small.textContent, buttons = $id('results').querySelectorAll('button');
  clearTimeout(searchTimer);
  document.activeElement.blur(); // closes a phone keyboard so the next screen shows
  for (const x of buttons) x.disabled = x !== b;
  small.textContent = 'Checking…';
  try { await pick(r.MundaneId); } finally {
    small.textContent = was;
    for (const x of buttons) x.disabled = false;
  }
}

// Big tap targets for the search results and class lists (kiosk and self sign-in).
function choice(text, small, onclick) {
  const b = el('button', text);
  b.append(el('small', small));
  b.onclick = onclick;
  return el('li', null).appendChild(b).parentNode;
}
const playerChoice = (r, onclick) => choice(r.Persona || r.UserName, `${r.ParkName || ''} · ${r.KAbbr || ''}`, onclick);
const classChoice = (c, onclick) => choice(c.ClassName, `Level ${jsork._priv.levelForCredits(c.total)} · ${c.total} credits`, onclick);

// Type-ahead: search a moment after the player stops typing.
let searchTimer;
$id('search-form').term.oninput = () => {
  clearTimeout(searchTimer);
  if ($id('search-form').term.value.trim().length >= 3) searchTimer = setTimeout(() => $id('search-form').requestSubmit(), 400);
};

const isSuspended = p => Number(p.Suspended) === 1;

// One kiosk lookup at a time: repeated taps during a slow lookup each ran it, and late ones reopened the class list after sign-in.
let kioskBusy = false;
const oneAtATime = fn => async (...args) => {
  if (kioskBusy) return;
  kioskBusy = true;
  try { return await fn(...args); } finally { kioskBusy = false; }
};

// offlinePlayer: offline, a player not in the downloaded list (a visitor, or a new player), with MundaneId 0.
const pick = oneAtATime(async (mundaneId, newNote = '', offlinePlayer = null) => {
  msg('kiosk-msg', 'Checking…');
  const p = current = { ...(offlinePlayer || (offline() ? offlineData().players.find(r => r.MundaneId === Number(mundaneId))
    : await jsork.player.getInfo(mundaneId))), newNote };
  if (isSuspended(p)) return done(`${p.Persona} is marked as suspended in the ORK.`, 'Please contact an officer.', READ_MS);
  if (await alreadySignedIn(p)) return done(`${p.Persona}, you're already signed in.`);
  // With the Jotform bypass on, unwaivered players sign in anyway; submit() notes it in the log. Offline, saveOffline() does.
  if (offline() || Number(p.Waivered) === 1 || settings().waiverBypass) return showClasses(p);
  return checkWaiver(p, false);
});

async function attendanceRows(s = settings(), detailId = s.detailId, date = s.date) {
  if (s.mode === 'event') return (await jsork.event.getAttendance(s.eventId, detailId)) || [];
  const d = await ork('Report/AttendanceForDate', { ParkId: s.parkId, Date: date });
  return d.Attendance || [];
}

// The setup an offline sign-in made now goes to.
const offlineSetup = (s = settings()) => ({ mode: s.mode, parkId: s.parkId, parkName: s.parkName, eventId: s.eventId, eventName: s.eventName,
  detailId: s.detailId, date: s.mode === 'park' ? today() : s.date, credits: s.credits });

async function alreadySignedIn(p) {
  if (offline()) return p.MundaneId > 0 && queue().some(q => q.mundaneId === p.MundaneId && setupKey(q.setup) === setupKey(offlineSetup()));
  return (await attendanceRows()).some(a => Number(a.MundaneId) === Number(p.MundaneId));
}

// Asks waiver.php, which holds the Jotform key server-side, whether the player has a Polaris waiver.
async function findWaiver(p) {
  const r = await fetch('waiver.php', { method: 'POST', body: JSON.stringify({ token: jsork.TOKEN, mundaneId: p.MundaneId, persona: p.Persona, given: p.GivenName, surname: p.Surname }) });
  const d = await r.json().catch(() => ({ error: `waiver.php: HTTP ${r.status}` }));
  if (d.error) throw new Error(d.error);
  return d.found ? d : null;
}

// Looks the player up in the Jotform waivers; sets the ORK flag only for players in the PM's kingdom.
async function checkWaiver(p, afterForm) {
  msg('kiosk-msg', 'Looking up your waiver…');
  let found = await findWaiver(p);
  // Jotform's API can return a just-submitted waiver without its answers for a few seconds, so look again before giving up.
  for (let i = 0; !found && afterForm && i < 2; i++) {
    await new Promise(r => setTimeout(r, 5000));
    found = await findWaiver(p);
  }
  if (!found) {
    for (const w of document.querySelectorAll('#k-waiver .who')) w.textContent = p.Persona;
    // The names waiver.php matches on (waiver_match.php), so the player types what will be found.
    $id('w-printed').textContent = [p.GivenName, p.Surname].map(s => (s || '').trim()).filter(Boolean).join(' ') || 'your first and last name';
    $id('w-persona').textContent = (p.Persona || '').trim() || 'NONE';
    if (!$id('waiver-frame').getAttribute('src')) $id('waiver-frame').src = WAIVER_URL;
    kioskStep('k-waiver');
    if (afterForm) msg('kiosk-msg', 'We can\'t see your waiver yet. Make sure you pressed Submit on the form, wait a few seconds, and try again.');
    return;
  }
  await applyWaiver(p, found);
  return showClasses(p);
}

// A Jotform waiver was found for p (a GetPlayer record): sets the ORK flag only for the PM's kingdom and a confirmed match.
async function applyWaiver(p, found) {
  if (found.personaOnly) {
    // The ORK has no surname to confirm it, and personas aren't unique, so this may be someone else's waiver.
    addLog('waiver-unconfirmed', p, `jotform ${found.id} matched by persona only (no surname in the ORK); ORK flag not changed, check and set it by hand`);
  } else if (CasiaMatch.sameKingdom(p, pm().KingdomId)) {
    const res = await ork('Player/UpdatePlayer', { Token: jsork.TOKEN, MundaneId: p.MundaneId, Active: Number(p.Active) ? 1 : 0, Waivered: 1 }, 'POST');
    if (!ok(res)) throw res;
    addLog('waiver-set', p, 'jotform ' + found.id);
  } else {
    addLog('waiver-found', p, `jotform ${found.id}; kingdom ${p.KingdomId}, ORK flag not changed`);
  }
}

$id('btn-waiver-done').onclick = guard(oneAtATime(() => checkWaiver(current, true)));

const playerClasses = async mundaneId => {
  const d = await ork('Player/GetPlayerClasses', { MundaneId: mundaneId });
  return (Array.isArray(d.Classes) ? d.Classes : Object.values(d.Classes || {}))
    .map(c => ({ ...c, total: (Number(c.Credits) || 0) + (Number(c.Reconciled) || 0) }));
};

// Adds one attendance row for the current setup (park day or event occurrence). Not jsork's, which can't send ReactivateInactive:
// ORK then marks an Inactive player Active once the attendance is saved. Only for the officer's own kingdom, like the waiver flag.
async function addAttendance(p, classId, credits, s = settings()) {
  const event = s.mode === 'event';
  const d = await ork('Attendance/AddAttendance', { Token: jsork.TOKEN, MundaneId: p.MundaneId, Persona: p.Persona, ClassId: classId,
    Credits: credits, Date: s.date, Flavor: '', Note: null, ParkId: event ? 0 : s.parkId, EventCalendarDetailId: event ? s.detailId : 0,
    ReactivateInactive: CasiaMatch.sameKingdom(p, pm().KingdomId) ? 1 : 0 });
  if (!ok(d)) throw d;
  if (Number(d.Reactivated) === 1) addLog('reactivated', p, 'Inactive to Active on sign-in');
}

async function showClasses(p) {
  // Offline there are no credit totals, so no levels.
  const classes = offline() ? offlineData().classes : await playerClasses(p.MundaneId);
  for (const w of document.querySelectorAll('#k-class .who')) w.textContent = p.Persona;
  $id('classes').replaceChildren(...classes.map(c => offline() ? choice(c.ClassName, '', guard(() => submit(p, c))) : classChoice(c, guard(() => submit(p, c)))));
  kioskStep('k-class');
}

async function submit(p, c) {
  const s = settings();
  for (const b of $id('classes').querySelectorAll('button')) b.disabled = true;
  if (s.offline) return saveOffline(p, c, s);
  msg('kiosk-msg', 'Signing you in…');
  await addAttendance(p, c.ClassId, s.credits, s);
  addLog('sign-in', p, `${c.ClassName} +${s.credits}` +
    (s.waiverBypass && Number(p.Waivered) !== 1 ? '; Needs waiver flag in the ORK or a Waiver signed' : ''));
  const before = jsork._priv.levelForCredits(c.total);
  const after = jsork._priv.levelForCredits(c.total + s.credits);
  const near = CasiaMatch.nearLevelText(c.total + s.credits);
  done(`Welcome, ${p.Persona}!`,
    (after > before ? `Level up! You're now a level ${after} ${c.ClassName}. ` : `${c.ClassName} · ${c.total + s.credits} credits. `) +
    (near ? near + ' ' : '') +
    (p.newNote || ''),
    p.newNote ? NOTE_MS : RESET_MS);
}

// Keeps an offline sign-in on this device until Maintenance loads it into Bulk add, where the waiver is checked again.
// waiver: 'flag' (ORK flag set), 'ok' or 'unconfirmed' (Jotform at download), 'none', or '' (a visitor: unknown).
function saveOffline(p, c, s) {
  const waiver = Number(p.Waivered) === 1 ? 'flag' : !p.MundaneId && !p.newPlayer ? '' : p.waiver || 'none';
  saveQueue([...queue(), { id: crypto.randomUUID(), at: new Date().toISOString(), setup: offlineSetup(s), mundaneId: p.MundaneId, persona: p.Persona,
    classId: c.ClassId, className: c.ClassName, waiver, newPlayer: p.newPlayer || null }]);
  addLog('offline-sign-in', p, `${c.ClassName} +${s.credits}` + (p.newPlayer ? '; new player' : p.MundaneId ? '' : '; not in the list') +
    (waiver === 'none' ? '; no waiver found' : ''));
  renderConfigLabel();
  if (waiver === 'none' && !s.waiverBypass) return done(`Thanks, ${p.Persona}! You're on the list.`, 'We couldn\'t find a Polaris waiver for you. Please see an officer.', READ_MS);
  done(`Welcome, ${p.Persona}!`, p.newPlayer ? 'Your ORK account will be made when the officer is back online.' : 'You\'re on the list. Your credit goes to the ORK when the officer is back online.');
}

// ---------- new player ----------

$id('btn-new').onclick = guard(async () => {
  const w = $id('new-waivered');
  w.hidden = w.disabled = !settings().waiverBypass;
  // The officer's kingdom only (another kingdom's players aren't ours to make). Defaults to the park day's park, else the officer's.
  const s = settings(), home = String(s.mode === 'park' ? s.parkId : pm().ParkId);
  const select = $id('new-form').parkId;
  const parks = offline() ? offlineData().parks : await kingdomParks().catch(() => []);
  select.replaceChildren(...(parks.length ? parks.map(p => el('option', p.Name, { value: p.ParkId })) : [el('option', 'Your park', { value: pm().ParkId })]));
  select.value = parks.some(p => String(p.ParkId) === home) ? home : String(pm().ParkId);
  kioskStep('k-new');
});

$id('new-form').onsubmit = guard(async e => {
  e.preventDefault();
  const f = e.target;
  f.querySelector('button').disabled = true;
  try {
    // Created in the chosen park, always in the PM's kingdom (the list holds only its parks).
    // Waivered only from the bypass's Yes (signed outside Jotform); otherwise the Jotform check sets it.
    const np = { persona: f.persona.value.trim(), given: f.given.value.trim(), surname: f.surname.value.trim(), email: f.email.value.trim(),
      userName: f.userName.value.trim(), parkId: Number(f.parkId.value), waivered: settings().waiverBypass && f.waivered.value === '1' };
    // Offline the account is made at upload (Maintenance → Add all).
    if (offline()) return await pick(0, '', { MundaneId: 0, Persona: np.persona, Waivered: np.waivered ? 1 : 0, newPlayer: np });
    msg('kiosk-msg', 'Creating your ORK account…');
    const made = await createOrkPlayer(np);
    if (made.taken) { f.userName.focus(); return msg('kiosk-msg', `The ORK username "${np.userName}" is already taken. Please choose another.`); }
    await pick(made.id, made.note);
  } finally {
    f.querySelector('button').disabled = false;
  }
});

// Makes the ORK account for the "I'm new" form's fields, from the kiosk or an offline upload. Returns { taken: true } if the
// username is in use, else { id, note }: the login details to give the player.
async function createOrkPlayer({ persona, given, surname, email, userName, parkId, waivered }) {
  // The ORK doesn't reject a taken username; it quietly adds a random suffix. Search misses personaless accounts.
  const taken = await new Promise((resolve, reject) => {
    $.post(ORK + '?', { call: 'SearchService/Player', type: 'USER', search: userName, limit: '2000', Token: jsork.TOKEN }, null, 'json')
      .done(d => ok(d) ? resolve((d.Result || []).some(x => String(x.UserName).toLowerCase() === userName.toLowerCase())) : reject(d))
      .fail((x, status) => reject(new Error(`Username check: ${status}`)));
  });
  if (taken) return { taken: true };
  // No email means no reset email, so the player gets a random password shown on screen.
  const password = email ? '' : newPassword();
  const res = await ork('Player/CreatePlayer', { Token: jsork.TOKEN, ParkId: parkId, UserName: userName,
    GivenName: given, Surname: surname, Persona: persona, Email: email,
    Waivered: waivered ? 1 : 0, IsActive: 1, ...(email ? {} : { Password: password }) }, 'POST');
  if (!ok(res)) throw res;
  let id = Number(res.Detail);
  if (!id) {
    const found = await jsork.searchservice.searchPlayer(persona);
    id = (found.find(x => x.UserName === userName) || {}).MundaneId;
  }
  if (!id) throw new Error('account created but not found yet — search for your name');
  // Logs say whether an email was given, never the address: the shared log is stored unencrypted.
  addLog('player-created', { MundaneId: id, Persona: persona }, (email ? 'email given' : 'no email') + (waivered ? '; Waivered (signed externally)' : ''));
  let note = `Your ORK username is ${userName} and your password is ${password}. Write it down, then change it at ork.amtgard.com.`;
  if (email) {
    // ORK emails a 24-hour temporary password and a login link. It fails if the ORK's outbound mail is off.
    const reset = await ork('Authorization/ResetPassword', { UserName: userName, Email: email }, 'POST').catch(e => e);
    addLog('password-email', { MundaneId: id, Persona: persona }, ok(reset) ? 'sent' : 'Failed: ' + errText(reset));
    note = ok(reset) ? `Check ${email} for your ORK login (username ${userName}). It expires in 24 hours.`
      : `We couldn't email your ORK login. Use "Forgot password" at ork.amtgard.com with username ${userName} and ${email}.`;
  }
  return { id, note };
}

// ---------- maintenance ----------

// CASIA title on the kiosk is the password-locked way into Maintenance; elsewhere it only opens the About menu.
document.querySelector('.menu h1 button').onclick = async () => {
  if (!$id('kiosk').hidden && await confirmPm()) openMaint();
};
// Setup / Maintenance / Kiosk tabs shown on both officer screens.
const screens = { setup: openSetup, maint: openMaint, awards: openAwards, kiosk: startKiosk };
for (const b of document.querySelectorAll('.screens button[data-screen]')) b.onclick = () => {
  if (b.hasAttribute('aria-current')) return; // already here; a reload would drop unsaved edits
  if (!$id('setup').hidden && setupDirty && !confirm('Discard unsaved setup changes?')) return;
  screens[b.dataset.screen]();
};
$id('btn-logout').onclick = () => { localStorage.removeItem('casia.pm'); jsork.logout(); $id('config-label').textContent = ''; show('login'); };

async function openMaint() {
  const s = settings();
  show('maint');
  msg('maint-msg');
  $id('m-date').value = s.date;
  if (s.mode === 'event') await loadOccurrences($id('m-detail'), s.eventId, s.detailId);
  renderLog();
  flushLog();
  renderServerLog();
  renderLinks();
  renderOfflineBox();
  await renderHistory();
}

$id('m-detail').onchange = () => renderHistory();
$id('m-date').onchange = () => renderHistory();

let classList = [];       // { ClassId, ClassName }, the same for every player
let historyRows = [];      // attendance rows loaded in Maintenance
const picked = new Set();   // AttendanceIds ticked for a multi-row update/remove
let sortKey = 'Persona', sortDir = 1;

// SetAttendance overwrites MundaneId, ClassId, Date and Credits together, so always send the row's current values.
async function setAttendance(a, changes) {
  const d = await ork('Attendance/SetAttendance', { Token: jsork.TOKEN, AttendanceId: a.AttendanceId, MundaneId: a.MundaneId,
    ClassId: a.ClassId, Date: a.Date, Credits: a.Credits, ...changes });
  if (!ok(d)) throw d;
}

const allClasses = async () => classList.length ? classList
  : (classList = (await playerClasses(pm().MundaneId)).map(c => ({ ClassId: c.ClassId, ClassName: c.ClassName })));

// Runs a maintenance change, then reloads the history and log; failures show in the message line.
async function maintAction(label, fn) {
  try { await fn(); } catch (err) { msg('maint-msg', label + ' failed: ' + errText(err)); return; }
  renderLog();
  await renderHistory();
}

// The occurrence/date picked above the history table, falling back to the current setup.
const viewDetail = (s = settings()) => Number($id('m-detail').value) || s.detailId;
const viewDate = (s = settings()) => $id('m-date').value || s.date;
// The setup Bulk add credits: the current one, moved to the date/occurrence picked above the history table.
const viewSetup = (s = settings()) => ({ ...s, detailId: viewDetail(s),
  date: s.mode === 'event' ? ($id('m-detail').selectedOptions[0]?.textContent.slice(0, 10) || s.date) : viewDate(s) });

async function renderHistory() {
  const s = settings();
  historyRows = [];
  picked.clear();
  drawHistory();
  renderBulk(); // its Date column follows the picked date
  try {
    historyRows = await attendanceRows(s, viewDetail(s), viewDate(s));
    drawHistory();
    msg('maint-msg', historyRows.length ? '' : 'No attendance recorded.');
  } catch (err) { msg('maint-msg', 'Could not load attendance: ' + errText(err)); }
}

const enteredBy = a => a.EnteredBy || a.EnteredById || '';
// The player's home kingdom: the park report calls it FromKingdomName, the event report KingdomName.
const kingdom = a => a.FromKingdomName || a.KingdomName || '';

// Rows matching the filter box, in the clicked header's order.
function shownRows() {
  const f = $id('m-filter').value.trim().toLowerCase();
  const val = a => sortKey === 'EnteredBy' ? enteredBy(a) : sortKey === 'Kingdom' ? kingdom(a) : a[sortKey];
  return historyRows
    .filter(a => !f || [a.Persona, kingdom(a), a.ClassName, enteredBy(a)].some(v => String(v).toLowerCase().includes(f)))
    .sort((x, y) => sortDir * (sortKey === 'Credits' ? x.Credits - y.Credits : String(val(x)).localeCompare(String(val(y)))));
}

function drawHistory() {
  for (const th of document.querySelectorAll('th[data-sort]')) {
    th.ariaSort = th.dataset.sort === sortKey ? (sortDir > 0 ? 'ascending' : 'descending') : 'none';
  }
  const shown = shownRows();
  $id('m-rows').replaceChildren(...shown.map(historyRow));
  // Filtered: "5 of 12", so the officer still sees the day's total.
  $id('m-total').textContent = `Total: ${shown.length === historyRows.length ? historyRows.length : `${shown.length} of ${historyRows.length}`}`;
  renderPicked();
}

for (const th of document.querySelectorAll('th[data-sort]')) {
  th.onclick = () => { sortDir = sortKey === th.dataset.sort ? -sortDir : 1; sortKey = th.dataset.sort; drawHistory(); };
}
$id('m-filter').oninput = drawHistory;

// Persona box with type-ahead from ORK search. .player is the chosen player (or the starting one); null until a suggestion is picked.
let pickerCount = 0;
function playerPicker(start = null) {
  const label = r => `${r.Persona} · ${r.ParkName || ''} ${r.KAbbr || ''}`.trim();
  const list = el('datalist', null, { id: 'picker-' + ++pickerCount });
  const input = el('input', null, { type: 'search', value: start ? start.Persona : '', placeholder: 'Type a persona…', autocomplete: 'off' });
  input.setAttribute('list', list.id);
  input.player = start;
  let found = [], timer;
  input.oninput = () => {
    const hit = found.find(r => label(r) === input.value);
    if (hit) { input.player = hit; input.value = hit.Persona; return; }
    input.player = null;
    clearTimeout(timer);
    const term = input.value.trim();
    if (term.length < 2) return;
    timer = setTimeout(async () => {
      const results = await jsork.searchservice.searchPlayer(term).catch(() => []);
      if (input.value.trim() !== term) return; // typing moved on
      found = results;
      list.replaceChildren(...results.slice(0, 25).map(r => el('option', null, { value: label(r) })));
    }, 300);
  };
  const wrap = el('span', null, { className: 'picker' });
  wrap.append(input, list);
  Object.defineProperty(wrap, 'player', { get: () => input.player });  return wrap;
}

function historyRow(a) {
  const tr = el('tr');
  const tick = el('input', null, { type: 'checkbox', checked: picked.has(a.AttendanceId), title: 'Select' });
  tick.onchange = () => { tick.checked ? picked.add(a.AttendanceId) : picked.delete(a.AttendanceId); renderPicked(); };
  tr.append(el('td').appendChild(tick).parentNode);
  for (const v of [a.Persona, kingdom(a), a.ClassName, a.Credits, a.Date, enteredBy(a)]) tr.append(el('td', v));
  const edit = el('button', 'Edit');
  edit.onclick = () => editRow(tr, a);
  const rm = el('button', 'Remove', { className: 'secondary' });
  rm.onclick = () => {
    if (!confirm(`Remove ${a.Persona} (${a.ClassName}, ${a.Credits}) from ORK attendance?`)) return;
    maintAction('Remove', async () => {
      await jsork.removeParkAttendance(a.AttendanceId);
      addLog('attendance-removed', a, `${a.AttendanceId} ${a.ClassName} ${a.Credits} ${a.Date}`);
    });
  };
  tr.append(el('td').appendChild(edit).parentNode, el('td').appendChild(rm).parentNode);
  return tr;
}

// Swaps a history row for inputs; searching the persona box lets a wrong player be swapped for the right one.
async function editRow(tr, a) {
  const classes = await allClasses().catch(err => { msg('maint-msg', 'Could not load classes: ' + errText(err)); return null; });
  if (!classes) return;
  const who = playerPicker({ MundaneId: a.MundaneId, Persona: a.Persona });
  const cls = el('select');
  cls.append(...classes.map(c => el('option', c.ClassName, { value: String(c.ClassId) })));
  cls.value = String(a.ClassId);
  const cr = el('input', null, { type: 'number', min: 1, max: 10, value: a.Credits });
  const date = el('input', null, { type: 'date', value: a.Date });
  const save = el('button', 'Save');
  save.onclick = () => {
    if (!who.player) return msg('maint-msg', 'Pick the player from the suggestions under the persona box.');
    if (!cls.value || !(Number(cr.value) > 0) || !date.value) return msg('maint-msg', 'Each field needs a value.');
    const c = { MundaneId: Number(who.player.MundaneId), ClassId: Number(cls.value), Credits: Number(cr.value), Date: date.value };
    const persona = who.player.Persona;
    const what = `${persona}, ${cls.selectedOptions[0].textContent}, ${c.Credits}, ${c.Date}`;
    maintAction('Edit', async () => {
      try {
        await setAttendance(a, c);
      } catch (err) {
        if (!(await readdDeleted(a, c, persona, what))) throw err;
        return;
      }
      addLog('attendance-edited', a, `${a.AttendanceId} → ${what}`);
    });
  };
  const cancel = el('button', 'Cancel', { className: 'secondary' });
  cancel.onclick = () => tr.replaceWith(historyRow(a));
  tr.replaceChildren(el('td'), el('td').appendChild(who).parentNode, el('td', kingdom(a)), ...[cls, cr, date].map(x => el('td').appendChild(x).parentNode), el('td'),
    el('td').appendChild(save).parentNode, el('td').appendChild(cancel).parentNode);
}

// After a failed edit: if ORK no longer has the record (deleted elsewhere), offer to add it again as a new record.
// Returns false when the record still exists, so the caller reports the original error.
async function readdDeleted(a, c, persona, what) {
  const s = settings();
  const rows = await attendanceRows(s, viewDetail(s), viewDate(s));
  if (rows.some(x => String(x.AttendanceId) === String(a.AttendanceId))) return false;
  const target = s.mode === 'event' || c.Date === viewDate(s) ? rows : await attendanceRows(s, viewDetail(s), c.Date);
  if (target.some(x => Number(x.MundaneId) === c.MundaneId)) throw new Error(`this record was deleted in ORK, and ${persona} already has attendance there.`);
  if (!confirm(`This attendance record was deleted in ORK.\n\nAdd it again as a NEW record?\n\n${what}`)) throw new Error('this record was deleted in ORK; it was not added again.');
  await addAttendance({ MundaneId: c.MundaneId, Persona: persona }, c.ClassId, c.Credits, { ...s, date: c.Date, detailId: viewDetail(s) });
  addLog('attendance-readded', { MundaneId: c.MundaneId, Persona: persona }, `was ${a.AttendanceId} → ${what}`);
  return true;
}

function renderPicked() {
  const shown = shownRows();
  $id('m-selected').hidden = !picked.size;
  $id('m-count').textContent = `${picked.size} selected`;
  $id('m-all').checked = shown.length > 0 && shown.every(a => picked.has(a.AttendanceId));
}

// Select all = every row the filter shows.
$id('m-all').onchange = () => {
  picked.clear();
  if ($id('m-all').checked) for (const a of shownRows()) picked.add(a.AttendanceId);
  for (const t of $id('m-rows').querySelectorAll('input[type=checkbox]')) t.checked = $id('m-all').checked;
  renderPicked();
};

const pickedRows = () => historyRows.filter(a => picked.has(a.AttendanceId));

// Applies one change to each picked row; reports every failure instead of stopping at the first.
async function eachPicked(rows, fn) {
  const failed = [];
  for (const a of rows) {
    try { await fn(a); } catch (err) { failed.push(`${a.Persona}: ${errText(err)}`); }
  }
  if (failed.length) throw new Error(`${failed.length} of ${rows.length}: ${failed.join('; ')}`);
}

$id('btn-m-update').onclick = () => {
  const credits = Number($id('m-credits').value) || null;
  const date = $id('m-newdate').value || null;
  if (!credits && !date) return msg('maint-msg', 'Enter new credits and/or a new date for the selected rows.');
  const rows = pickedRows();
  const what = [credits && `credits to ${credits}`, date && `date to ${date}`].filter(Boolean).join(' and ');
  if (!confirm(`WARNING: this changes ${rows.length} ORK attendance record${rows.length > 1 ? 's' : ''}: ${what}.\n\n` +
    `${rows.map(a => a.Persona).join(', ')}\n\nThere is no undo. Continue?`)) return;
  maintAction('Update', () => eachPicked(rows, async a => {
    await setAttendance(a, { ...(credits && { Credits: credits }), ...(date && { Date: date }) });
    addLog('attendance-edited', a, `${a.AttendanceId} ${what}`);
  }));
};

$id('btn-m-remove').onclick = () => {
  const rows = pickedRows();
  if (!confirm(`WARNING: remove ${rows.length} ORK attendance record${rows.length > 1 ? 's' : ''}?\n\n` +
    `${rows.map(a => a.Persona).join(', ')}\n\nThere is no undo. Continue?`)) return;
  maintAction('Remove', () => eachPicked(rows, async a => {
    await jsork.removeParkAttendance(a.AttendanceId);
    addLog('attendance-removed', a, `${a.AttendanceId} ${a.ClassName} ${a.Credits} ${a.Date}`);
  }));
};

// ---------- bulk add ----------

let bulk = [];          // rows being edited: { line, results, mundaneId, classId, credits, status }

$id('b-file').onchange = async () => {
  const file = $id('b-file').files[0];
  if (file) $id('b-text').value = await file.text();
};

// Not jsork's search, which stops at 20 alphabetically and could cut off a local player with a common name. 100 is the ORK's maximum.
function lookupPlayer(term) {
  return new Promise((resolve, reject) => {
    $.post(ORK + '?', { call: 'SearchService/Player', type: 'All', search: term, limit: '100', Token: jsork.TOKEN }, null, 'json')
      .done(d => {
        if (!ok(d)) return reject(d);
        const { ParkId, KingdomId } = pm();
        resolve({ results: CasiaMatch.rankPlayers(d.Result || [], term, ParkId, KingdomId),
          mundaneId: String((CasiaMatch.bestPlayer(d.Result || [], term, ParkId, KingdomId) || {}).MundaneId || '') });
      })
      .fail((x, status) => reject(new Error(`Player search: ${status}`)));
  });
}

$id('btn-bulk-check').onclick = async () => {
  const lines = CasiaMatch.parseBulk($id('b-text').value);
  if (!lines.length) return msg('bulk-msg', 'Enter at least one "Persona,Class" line.');
  // Dated rows are for park days; in an event they would all pile onto one occurrence.
  if (settings().mode === 'event' && lines.some(l => l.date)) return msg('bulk-msg', 'Rows with their own dates only work for a park day. Change Setup to the park first.');
  const btn = $id('btn-bulk-check');
  btn.disabled = true;
  try {
    await allClasses();
    bulk = [];
    for (const [i, l] of lines.entries()) {
      msg('bulk-msg', `Looking up ${i + 1} of ${lines.length}…`);
      const found = l.persona.length >= 2 ? await lookupPlayer(l.persona) : { results: [], mundaneId: '' };
      bulk.push({
        line: l, ...found,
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

// A sheet row's own date, otherwise the date picked in Maintenance.
// An offline sign-in (b.setup) keeps the setup it was made for.
const bulkDate = (b, target = viewSetup()) => b.setup ? b.setup.date : b.line.date || target.date;

function renderBulk() {
  $id('b-table').hidden = $id('b-actions').hidden = !bulk.length;
  $id('b-all').checked = bulk.length > 0 && bulk.every(b => b.picked);
  $id('b-rows').replaceChildren(...bulk.map((b, i) => {
    const tick = el('input', null, { type: 'checkbox', checked: !!b.picked, title: 'Select', ariaLabel: `Select ${b.line.persona}` });
    tick.onchange = () => { b.picked = tick.checked; $id('b-all').checked = bulk.every(x => x.picked); };
    const who = el('select');
    who.append(el('option', b.newPlayer ? `New player "${b.line.persona}": Add all makes the account` : b.results.length ? `— choose "${b.line.persona}" —` : `"${b.line.persona}" not found`, { value: '' }),
      ...b.results.map(r => el('option', `${r.Persona} · ${r.ParkName || ''} ${r.KAbbr || ''}${Number(r.Waivered) === 1 ? '' : ' · NO WAIVER'}`,
        { value: String(r.MundaneId) })));
    who.value = b.mundaneId;
    who.onchange = () => { b.mundaneId = who.value; };
    // Re-looks up this row only; Enter or leaving the box runs it. An added row is already in the ORK, so it has nothing to change.
    const again = el('input', null, { type: 'search', placeholder: 'Search', ariaLabel: `Search again for ${b.line.persona}`, hidden: b.status === 'Added' });
    again.onchange = async () => {
      const term = again.value.trim();
      if (term.length < 2) return msg('bulk-msg', 'Type at least 2 letters to search.');
      again.disabled = true;
      try {
        const { results, mundaneId } = await lookupPlayer(term);
        Object.assign(b, { line: { ...b.line, persona: term }, results, mundaneId, status: '' });
        msg('bulk-msg', results.length ? `${results.length} found for "${term}". Check that row's Player.` : `No one found for "${term}".`);
        renderBulk();
      } catch (err) {
        again.disabled = false;
        msg('bulk-msg', 'Search failed: ' + errText(err));
      }
    };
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
    const s = b.setup;
    tr.append(el('td').appendChild(tick).parentNode, el('td', s ? `${s.mode === 'event' ? s.eventName : s.parkName || 'Park ' + s.parkId} ${s.date}` : bulkDate(b)));
    const whoCell = el('td');
    whoCell.append(who, again);
    tr.append(whoCell);
    for (const c of [cls, cr]) tr.append(el('td').appendChild(c).parentNode);
    tr.append(el('td', [b.status, b.extra, b.note].filter(Boolean).join('. ')), el('td').appendChild(rm).parentNode);
    return tr;
  }));
}

// These only change the list on screen; nothing reaches the ORK until Add all.
$id('b-all').onchange = () => { for (const b of bulk) b.picked = $id('b-all').checked; renderBulk(); };
$id('btn-bulk-drop').onclick = () => {
  if (!bulk.some(b => b.picked)) return msg('bulk-msg', 'Tick the rows to remove first.');
  bulk = bulk.filter(b => !b.picked);
  msg('bulk-msg');
  renderBulk();
};
$id('btn-bulk-clear').onclick = () => {
  if (bulk.some(b => b.status !== 'Added') && !confirm(`Clear all ${bulk.length} rows and the list box?`)) return;
  bulk = [];
  $id('b-text').value = $id('b-file').value = '';
  msg('bulk-msg');
  renderBulk();
};

$id('btn-bulk-submit').onclick = async () => {
  const todo = bulk.filter(b => b.status !== 'Added');
  if (todo.some(b => (!b.mundaneId && !b.newPlayer) || !b.classId || !(b.credits > 0))) return msg('bulk-msg', 'Every row needs a player, a class and credits. Drop rows you don\'t want.');
  const btns = ['btn-bulk-submit', 'btn-bulk-drop', 'btn-bulk-clear'].map($id);
  for (const x of btns) x.disabled = true;
  try {
    const target = viewSetup();
    const signedIn = {}; // setup and date: Set of MundaneIds, loaded once each
    for (const b of todo) {
      // An offline new player whose row wasn't pointed at an existing player: make the account now.
      if (b.newPlayer && !b.mundaneId) {
        try {
          const made = await createOrkPlayer(b.newPlayer);
          if (made.taken) { b.status = `Username "${b.newPlayer.userName}" is taken: no account made. Pick the player above if they exist.`; renderBulk(); continue; }
          b.mundaneId = String(made.id);
          b.results = [{ MundaneId: made.id, Persona: b.newPlayer.persona, KingdomId: pm().KingdomId, Waivered: b.newPlayer.waivered ? 1 : 0 }];
          b.note = 'Give the player their login: ' + made.note;
        } catch (err) { b.status = 'Failed to make the account: ' + errText(err); renderBulk(); continue; }
      }
      const p = b.results.find(r => String(r.MundaneId) === b.mundaneId);
      const c = classList.find(x => String(x.ClassId) === b.classId);
      const setup = b.setup ? { ...b.setup, credits: b.credits } : { ...target, date: bulkDate(b, target) };
      const already = signedIn[setupKey(setup) + setup.date] ||= new Set((await attendanceRows(setup)).map(a => String(a.MundaneId)));
      if (already.has(b.mundaneId)) b.status = 'Already signed in';
      else if (isSuspended(p)) b.status = 'Suspended in the ORK: not added';
      else {
        try {
          await addAttendance(p, c.ClassId, b.credits, setup);
          already.add(b.mundaneId);
          addLog('bulk-add', p, `${c.ClassName} +${b.credits} ${setup.date}` + (b.setup ? ' (offline sign-in)' : ''));
          b.status = 'Added';
          if (b.setup) b.extra = Number(p.Waivered) === 1 ? '' : await uploadWaiver(p);
        } catch (err) { b.status = 'Failed: ' + errText(err); }
      }
      // In the ORK now, so off this device.
      if (b.queueId && ['Added', 'Already signed in'].includes(b.status)) saveQueue(queue().filter(q => q.id !== b.queueId));
      renderBulk();
    }
    const added = bulk.filter(b => b.status === 'Added');
    const dates = new Set(added.map(b => bulkDate(b, target)));
    msg('bulk-msg', `${added.length} of ${bulk.length} added${dates.size === 1 ? ' to ' + [...dates][0] : dates.size ? ` across ${dates.size} dates` : ''}.`);
    renderLog();
    renderOfflineBox();
    renderConfigLabel();
    await renderHistory();
  } catch (err) {
    msg('bulk-msg', 'Bulk add failed: ' + errText(err));
  } finally {
    for (const x of btns) x.disabled = false;
  }
};

// ---------- offline sign-ins ----------

function renderOfflineBox() {
  const n = queue().length;
  $id('offline-box').hidden = !n;
  $id('o-count').textContent = `${n} sign-in${n === 1 ? '' : 's'} made offline, not in the ORK yet. Each stays on this device until Add all puts it in the ORK.`;
}

// An offline sign-in's waiver, looked up now with the kiosk's rules (and its admin email). Text for the Status column.
async function uploadWaiver(p) {
  try {
    const full = await jsork.player.getInfo(p.MundaneId);
    if (Number(full.Waivered) === 1) return '';
    const found = await findWaiver(full);
    if (!found) return 'NO WAIVER found in Jotform';
    await applyWaiver(full, found);
    return found.personaOnly ? 'Waiver matched by persona only: flag not set, check it'
      : CasiaMatch.sameKingdom(full, pm().KingdomId) ? 'Waiver found: ORK flag set' : 'Waiver found (other kingdom: flag not set)';
  } catch (err) { return 'Waiver not checked: ' + errText(err); }
}

// The ORK record for a player picked by id. The search gives the park and kingdom names like a typed row; GetPlayer, for
// a player renamed since, has no park name. Null if neither finds them.
async function orkPlayer(persona, mundaneId) {
  const hit = await lookupPlayer(persona).then(f => f.results.find(r => Number(r.MundaneId) === Number(mundaneId)), () => null);
  const p = hit || await jsork.player.getInfo(mundaneId).catch(() => null);
  return p && p.Persona ? { ...p, MundaneId: mundaneId } : null;
}

$id('btn-offline-load').onclick = async () => {
  if (bulk.some(b => b.status !== 'Added') && !confirm('Replace the rows already in Bulk add?')) return;
  const btn = $id('btn-offline-load');
  btn.disabled = true;
  try {
    await allClasses();
    bulk = [];
    const saved = queue();
    for (const [i, q] of saved.entries()) {
      msg('bulk-msg', `Checking ${i + 1} of ${saved.length}…`);
      // A visitor typed their name, so find them like a typed Bulk add row. A new player has no account until Add all.
      let found = { results: [], mundaneId: '' };
      if (q.mundaneId) {
        const p = await orkPlayer(q.persona, q.mundaneId);
        found = p ? { results: [p], mundaneId: String(q.mundaneId) } : found;
      } else if (!q.newPlayer) found = await lookupPlayer(q.persona).catch(() => found);
      bulk.push({ line: { persona: q.persona, className: q.className }, ...found, classId: String(q.classId), credits: q.setup.credits,
        setup: q.setup, queueId: q.id, newPlayer: q.newPlayer,
        status: '', extra: q.waiver === 'none' ? 'No waiver at the kiosk: checked again at Add all' : '' });
    }
    renderBulk();
    msg('bulk-msg', `${saved.length} offline sign-in${saved.length === 1 ? '' : 's'} loaded. They go to the park day or event they were made for. Check each row, then Add all.`);
    $id('b-table').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    msg('bulk-msg', 'Could not load offline sign-ins: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};

$id('btn-offline-discard').onclick = () => {
  const n = queue().length;
  if (!confirm(`Delete all ${n} offline sign-in${n === 1 ? '' : 's'} from this device? Any not yet added to the ORK are lost.`)) return;
  addLog('offline-discarded', null, `${n} sign-ins`);
  saveQueue([]);
  renderOfflineBox();
  renderConfigLabel();
};

function renderLog() {
  const log = JSON.parse(localStorage.getItem('casia.log') || '[]').slice(0, 200);
  $id('m-log').replaceChildren(...log.map(l => {
    const tr = el('tr');
    for (const v of [l.at, l.type, l.persona || '', l.detail]) tr.append(el('td', v));
    return tr;
  }));
}

// The shared log from every device on this site (log.php), newest first.
async function renderServerLog() {
  msg('s-log-msg', 'Loading…');
  try {
    const r = await fetch('log.php', { method: 'POST', body: JSON.stringify({ token: pm().Token, read: 500 }) });
    const d = await r.json().catch(() => ({ error: `log.php: HTTP ${r.status}` }));
    if (d.error) throw new Error(d.error);
    $id('s-log').replaceChildren(...d.entries.map(l => {
      const tr = el('tr');
      for (const v of [new Date(l.at).toLocaleString(), l.device, l.officer, l.type, l.persona, l.detail]) tr.append(el('td', v));
      return tr;
    }));
    const waiting = JSON.parse(localStorage.getItem('casia.pending') || '[]').length;
    msg('s-log-msg', waiting ? `${waiting} entr${waiting > 1 ? 'ies' : 'y'} from this device not sent yet.` : '');
  } catch (err) { msg('s-log-msg', 'Could not load the shared log: ' + errText(err)); }
}
$id('btn-s-log').onclick = renderServerLog;

// The BOM makes Excel read names like "Élan" as UTF-8.
function downloadCsv(name, headers, rows) {
  const url = URL.createObjectURL(new Blob(['﻿' + CasiaMatch.toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' }));
  el('a', null, { href: url, download: `${name}-${today()}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$id('btn-m-log-csv').onclick = () => downloadCsv('casia-device-log', ['When', 'What', 'Persona', 'Mundane ID', 'Detail'],
  JSON.parse(localStorage.getItem('casia.log') || '[]').map(l => [l.at, l.type, l.persona, l.mundaneId, l.detail]));

$id('btn-s-log-csv').onclick = async () => {
  try {
    const r = await fetch('log.php', { method: 'POST', body: JSON.stringify({ token: pm().Token, read: 50000 }) });
    const d = await r.json().catch(() => ({ error: `log.php: HTTP ${r.status}` }));
    if (d.error) throw new Error(d.error);
    downloadCsv('casia-all-devices-log', ['When', 'Device', 'Officer', 'Officer ID', 'What', 'Persona', 'Mundane ID', 'Detail', 'Device clock'],
      d.entries.map(l => [new Date(l.at).toLocaleString(), l.device, l.officer, l.officer_id, l.type, l.persona, l.mundane_id, l.detail, l.device_at]));
  } catch (err) { msg('s-log-msg', 'Could not download the shared log: ' + errText(err)); }
};

// ---------- bulk awards ----------
// Its own Date, Given by and Given at, so nothing here depends on Setup's park day or event.

let awardList = null;        // the kingdom's awards, minus Custom Award/Title (those need a typed name, entered in the ORK)
let awRows = [];             // { line, results, mundaneId, awardId, rank, note, held, status, picked }; held: undefined while reading, null if unreadable
let givenByPicker = null;
const heldCache = new Map(); // MundaneId → promise of their ORK awards, or null if they couldn't be read
const chosenAward = b => (awardList || []).find(w => String(w.KingdomAwardId) === b.awardId) || null;

async function openAwards() {
  show('awards');
  // Like Setup: Maintenance and Kiosk need a saved setup.
  for (const b of document.querySelectorAll('#awards .screens button[data-screen=maint], #awards .screens button[data-screen=kiosk]')) b.disabled = !settings();
  if (!$id('aw-date').value) $id('aw-date').value = today();
  if (!givenByPicker) $id('aw-givenby').append(givenByPicker = playerPicker(JSON.parse(localStorage.getItem('casia.givenBy') || 'null')));
  msg('aw-msg', 'Loading awards and parks…');
  try {
    if (!$id('aw-at').options.length) {
      const parks = await kingdomParks();
      $id('aw-at').replaceChildren(el('option', '— choose —', { value: '' }), el('option', 'The kingdom', { value: 'k' }),
        ...parks.map(p => el('option', p.Name, { value: String(p.ParkId) })));
      $id('aw-at').value = localStorage.getItem('casia.givenAt') || '';
    }
    if (!awardList) {
      const d = await ork('Kingdom/GetAwardList', { KingdomId: pm().KingdomId, OfficerRole: 'Awards' });
      if (!ok(d)) throw d;
      awardList = Object.values(d.Awards || {}).filter(w => !CasiaMatch.isCustomAward(w))
        .sort((x, y) => x.KingdomAwardName.localeCompare(y.KingdomAwardName));
    }
    msg('aw-msg');
  } catch (err) {
    msg('aw-msg', 'Could not load awards or parks: ' + errText(err) + '. Open the Awards tab again to retry.');
  }
}
$id('aw-at').onchange = () => localStorage.setItem('casia.givenAt', $id('aw-at').value);
$id('aw-file').onchange = async () => {
  const file = $id('aw-file').files[0];
  if (file) $id('aw-text').value = await file.text();
};

function heldAwards(id) {
  if (!heldCache.has(id)) {
    heldCache.set(id, ork('Player/AwardsForPlayer', { MundaneId: id }).then(d => {
      if (!ok(d)) throw d;
      return Object.values(d.Awards || {}).filter(h => !Number(h.Revoked));
    }).catch(() => { heldCache.delete(id); return null; })); // a failed read is retried next time
  }
  return heldCache.get(id);
}

// A ladder award with no level given gets the player's next one.
function prefillLevel(b) {
  const w = chosenAward(b);
  if (w && CasiaMatch.isLadder(w) && !b.rank && b.held) b.rank = CasiaMatch.nextLevel(b.held, w);
}

// After the row's player changes: read their awards again, then redraw.
async function rereadHeld(b) {
  const id = b.mundaneId;
  b.held = undefined;
  b.rank = b.line.rank;
  renderAwards();
  if (!id) return;
  const held = await heldAwards(id);
  if (b.mundaneId !== id) return; // changed again meanwhile
  b.held = held;
  prefillLevel(b);
  renderAwards();
}

$id('btn-aw-check').onclick = async () => {
  const lines = CasiaMatch.parseAwards($id('aw-text').value);
  if (!lines.length) return msg('aw-msg', 'Enter at least one "Amtgard Name, Award, Level, Note" line.');
  if (!awardList) return msg('aw-msg', 'The award list did not load. Open the Awards tab again to retry.');
  const btn = $id('btn-aw-check');
  btn.disabled = true;
  try {
    awRows = [];
    heldCache.clear(); // awards may have been entered in the ORK since the last check
    for (const [i, l] of lines.entries()) {
      msg('aw-msg', `Looking up ${i + 1} of ${lines.length}…`);
      const found = l.persona.length >= 2 ? await lookupPlayer(l.persona) : { results: [], mundaneId: '' };
      const b = { line: l, ...found, awardId: String((CasiaMatch.findAward(awardList, l.award) || {}).KingdomAwardId || ''),
        rank: l.rank, note: l.note, held: null, status: '' };
      if (b.mundaneId) b.held = await heldAwards(b.mundaneId);
      prefillLevel(b);
      awRows.push(b);
    }
    msg('aw-msg', 'Check each row, fix any blanks and anything in the Check column, then Add all.');
    renderAwards();
  } catch (err) {
    msg('aw-msg', 'Lookup failed: ' + errText(err));
  } finally {
    btn.disabled = false;
  }
};

// What the officer should look at before adding this row; '' if nothing.
function awardRowCheck(b) {
  const p = b.results.find(r => String(r.MundaneId) === b.mundaneId), w = chosenAward(b);
  if (!p || !w || b.status === 'Added') return '';
  if (!CasiaMatch.sameKingdom(p, pm().KingdomId)) return 'Other kingdom: will be skipped.';
  return b.held === undefined ? 'Reading their awards…' : CasiaMatch.awardCheck(b.held, w, b.rank);
}

function renderAwards() {
  $id('aw-table').hidden = $id('aw-actions').hidden = !awRows.length;
  $id('aw-all').checked = awRows.length > 0 && awRows.every(b => b.picked);
  $id('aw-rows').replaceChildren(...awRows.map((b, i) => {
    const tick = el('input', null, { type: 'checkbox', checked: !!b.picked, title: 'Select', ariaLabel: `Select ${b.line.persona}` });
    tick.onchange = () => { b.picked = tick.checked; $id('aw-all').checked = awRows.every(x => x.picked); };
    const who = el('select', null, { title: 'Player' });
    who.append(el('option', b.results.length ? `— choose "${b.line.persona}" —` : `"${b.line.persona}" not found`, { value: '' }),
      ...b.results.map(r => el('option', `${r.Persona} · ${r.ParkName || ''} ${r.KAbbr || ''}`, { value: String(r.MundaneId) })));
    who.value = b.mundaneId;
    who.onchange = () => { b.mundaneId = who.value; rereadHeld(b); };
    const again = el('input', null, { type: 'search', placeholder: 'Search', ariaLabel: `Search again for ${b.line.persona}`, hidden: b.status === 'Added' });
    again.onchange = async () => {
      const term = again.value.trim();
      if (term.length < 2) return msg('aw-msg', 'Type at least 2 letters to search.');
      again.disabled = true;
      try {
        const { results, mundaneId } = await lookupPlayer(term);
        Object.assign(b, { line: { ...b.line, persona: term }, results, mundaneId, status: '' });
        msg('aw-msg', results.length ? `${results.length} found for "${term}". Check that row's Player.` : `No one found for "${term}".`);
        rereadHeld(b);
      } catch (err) {
        again.disabled = false;
        msg('aw-msg', 'Search failed: ' + errText(err));
      }
    };
    const award = el('select', null, { title: 'Award' });
    award.append(el('option', b.line.award ? `— "${b.line.award}"? —` : '— award —', { value: '' }),
      ...awardList.map(w => el('option', w.KingdomAwardName, { value: String(w.KingdomAwardId) })));
    award.value = b.awardId;
    award.onchange = () => { b.awardId = award.value; b.rank = b.line.rank; prefillLevel(b); renderAwards(); };
    const rank = el('input', null, { type: 'number', min: 1, max: 12, value: b.rank || '', title: 'Level' });
    rank.onchange = () => { b.rank = Number(rank.value) > 0 ? Math.floor(Number(rank.value)) : null; renderAwards(); };
    const note = el('input', null, { value: b.note, title: 'Note', placeholder: 'Note' });
    note.onchange = () => { b.note = note.value.trim(); };
    const rm = el('button', '✕', { className: 'secondary', title: 'Drop this row' });
    rm.onclick = () => { awRows.splice(i, 1); renderAwards(); };
    const cell = (label, ...xs) => {
      const td = el('td');
      td.append(...xs);
      td.setAttribute('data-label', label);
      return td;
    };
    const tr = el('tr');
    tr.append(cell('', tick), cell('Player', who, again), cell('Award', award), cell('Level', rank), cell('Note', note),
      cell('Check', awardRowCheck(b)), cell('Status', b.status), cell('', rm));
    return tr;
  }));
}

// These only change the list on screen; nothing reaches the ORK until Add all.
$id('aw-all').onchange = () => { for (const b of awRows) b.picked = $id('aw-all').checked; renderAwards(); };
$id('btn-aw-drop').onclick = () => {
  if (!awRows.some(b => b.picked)) return msg('aw-msg', 'Tick the rows to remove first.');
  awRows = awRows.filter(b => !b.picked);
  msg('aw-msg');
  renderAwards();
};
$id('btn-aw-clear').onclick = () => {
  if (awRows.some(b => b.status !== 'Added') && !confirm(`Clear all ${awRows.length} rows and the list box?`)) return;
  awRows = [];
  $id('aw-text').value = $id('aw-file').value = '';
  msg('aw-msg');
  renderAwards();
};

$id('btn-aw-submit').onclick = async () => {
  const date = $id('aw-date').value, by = givenByPicker && givenByPicker.player, at = $id('aw-at').value;
  if (!date) return msg('aw-msg', 'Choose the Date the awards were given.');
  if (!by) return msg('aw-msg', 'Choose Given by: type a name, then pick it from the suggestions.');
  if (!at) return msg('aw-msg', 'Choose where the awards were given (Given at).');
  const todo = awRows.filter(b => b.status !== 'Added');
  if (todo.some(b => { const w = chosenAward(b); return !b.mundaneId || !w || (CasiaMatch.isLadder(w) && !b.rank); })) {
    return msg('aw-msg', 'Every row needs a player, an award and, for ladder awards, a level. Drop rows you don\'t want.');
  }
  const atName = $id('aw-at').selectedOptions[0].textContent;
  const btns = ['btn-aw-submit', 'btn-aw-drop', 'btn-aw-clear', 'btn-aw-check'].map($id);
  for (const x of btns) x.disabled = true;
  try {
    for (const b of todo) {
      const p = b.results.find(r => String(r.MundaneId) === b.mundaneId);
      const w = chosenAward(b);
      const rank = CasiaMatch.isLadder(w) ? b.rank : 0;
      if (!CasiaMatch.sameKingdom(p, pm().KingdomId)) b.status = 'Other kingdom: not added';
      else {
        try {
          // The ORK needs a park or a kingdom as the place; the kingdom is always sent, so a park award also records its kingdom.
          const d = await ork('Player/AddAward', { Token: jsork.TOKEN, RecipientId: p.MundaneId, KingdomAwardId: w.KingdomAwardId, Rank: rank,
            Date: date, GivenById: by.MundaneId, Note: b.note, KingdomId: pm().KingdomId, ParkId: at === 'k' ? 0 : Number(at) }, 'POST');
          if (!ok(d)) throw d;
          heldCache.delete(b.mundaneId);
          addLog('award-given', p, `${w.KingdomAwardName}${rank ? ' ' + rank : ''} on ${date}, given by ${by.Persona} at ${atName}${b.note ? ': ' + b.note : ''}`);
          b.status = 'Added';
        } catch (err) { b.status = 'Failed: ' + errText(err); }
      }
      renderAwards();
    }
    localStorage.setItem('casia.givenBy', JSON.stringify({ MundaneId: by.MundaneId, Persona: by.Persona }));
    msg('aw-msg', `${awRows.filter(b => b.status === 'Added').length} of ${awRows.length} added.`);
  } finally {
    for (const x of btns) x.disabled = false;
  }
};

// ---------- self sign-in links (signin.php) ----------
// Players open ?join=CODE on their own phone and ask to be signed in; nothing reaches the ORK until an officer
// loads the requests into Bulk add here. The phone never has an officer token.

const joinCode = new URLSearchParams(location.search).get('join');
const joinUrl = code => location.origin + location.pathname + '?join=' + code;
let joinCredits = 0; // what this link's sign-in is worth

async function signin(body) {
  const r = await fetch('signin.php', { method: 'POST', body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: `signin.php: HTTP ${r.status}` }));
  if (d.error) throw new Error(d.error);
  return d;
}

function joinStep(id) {
  for (const d of document.querySelectorAll('#join > div')) d.hidden = d.id !== id;
  msg('join-msg');
}

async function startJoin() {
  show('join');
  joinStep('');
  msg('join-msg', 'Loading…');
  try {
    const info = await signin({ action: 'info', code: joinCode });
    $id('j-title').textContent = 'Sign in: ' + info.label;
    joinCredits = info.credits;
    joinAgain();
  } catch (err) { msg('join-msg', errText(err)); }
}

function joinAgain() {
  $id('j-search-form').reset();
  $id('j-results').replaceChildren();
  joinStep('j-search');
}
$id('j-again').onclick = joinAgain;
$id('j-back').onclick = joinAgain;

$id('j-search-form').onsubmit = async e => {
  e.preventDefault();
  const term = e.target.term.value.trim();
  msg('join-msg', 'Searching…');
  try {
    const results = await jsork.searchservice.searchPlayer(term);
    msg('join-msg', results.length ? '' : 'No one found. Try another spelling. New to Amtgard? Please see an officer.');
    $id('j-results').replaceChildren(...results.map(r => playerChoice(r, () => joinClasses(r))));
  } catch (err) { msg('join-msg', 'Search failed: ' + errText(err)); }
};

async function joinClasses(r) {
  if (isSuspended(r)) return msg('join-msg', `${r.Persona} is marked as suspended in the ORK. Please contact an officer.`);
  msg('join-msg', 'Loading your classes…');
  try {
    const classes = await playerClasses(r.MundaneId);
    $id('j-who').textContent = r.Persona;
    $id('j-classes').replaceChildren(...classes.map(c => classChoice(c, () => joinSend(r, c))));
    joinStep('j-class');
  } catch (err) { msg('join-msg', 'Could not load your classes: ' + errText(err)); }
}

async function joinSend(r, c) {
  const buttons = $id('j-classes').querySelectorAll('button');
  for (const b of buttons) b.disabled = true;
  msg('join-msg', 'Sending…');
  try {
    const d = await signin({ action: 'request', code: joinCode, mundaneId: r.MundaneId, persona: r.Persona, classId: c.ClassId, className: c.ClassName });
    const near = CasiaMatch.nearLevelText(c.total + joinCredits);
    $id('j-done-text').textContent = d.already ? `${r.Persona}, you've already asked to be signed in.` :
      `Thanks, ${r.Persona}! An officer will add your ${c.ClassName} credit.` + (near ? ` After that: ${near}` : '');
    joinStep('j-done');
  } catch (err) {
    msg('join-msg', 'Could not send: ' + errText(err));
    for (const b of buttons) b.disabled = false;
  }
}

// Maintenance: this officer's open links, newest-closing first.
async function renderLinks() {
  try {
    const { links } = await signin({ action: 'mine', token: pm().Token });
    $id('l-rows').replaceChildren(...links.map(linkRow));
    msg('link-msg', links.length ? '' : 'No open sign-in links.');
  } catch (err) { msg('link-msg', 'Could not load sign-in links: ' + errText(err)); }
}

function linkRow(l) {
  const tr = el('tr');
  // A weekly link shows its window, and the count of its latest night.
  tr.append(el('td', l.label), el('td', l.weekly ? `Weekly: ${l.weekly}` + (l.paused ? ' (paused)' : '') : new Date(l.expires * 1000).toLocaleString()),
    el('td', String(l.count) + (l.weekly && l.night ? ` on ${l.night}` : '')));
  const copy = el('button', 'Copy link');
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(joinUrl(l.code)); msg('link-msg', 'Copied: ' + joinUrl(l.code)); }
    catch { prompt('Copy this link:', joinUrl(l.code)); }
  };
  const load = el('button', 'Load requests');
  load.onclick = () => loadRequests(l);
  const close = el('button', 'Close', { className: 'secondary' });
  close.onclick = async () => {
    if (!confirm(`Close the sign-in link for ${l.label}? Players can't use it after this.`)) return;
    try { await signin({ action: 'close', token: pm().Token, code: l.code }); } catch (err) { return msg('link-msg', 'Close failed: ' + errText(err)); }
    renderLinks();
  };
  const buttons = [copy, load, close];
  if (l.weekly) {
    const pause = el('button', l.paused ? 'Resume' : 'Pause', { className: 'secondary' });
    pause.onclick = async () => {
      try { await signin({ action: 'pause', token: pm().Token, code: l.code, paused: !l.paused }); } catch (err) { return msg('link-msg', 'Pause failed: ' + errText(err)); }
      addLog(l.paused ? 'link-resumed' : 'link-paused', null, l.label);
      renderLinks();
    };
    buttons.splice(2, 0, pause);
  }
  tr.append(...buttons.map(b => el('td').appendChild(b).parentNode));
  return tr;
}

$id('btn-link-new').onclick = async () => {
  const s = settings();
  const weekly = s.mode === 'event' && $id('link-weekly').checked;
  try {
    let times = null;
    if (weekly) {
      // The setup's occurrence sets the weekly day and times; the server checks them.
      const d = await ork('Event/GetEventDetails', { EventId: s.eventId });
      const o = (d.CalendarEventDetails || []).find(x => Number(x.EventCalendarDetailId) === Number(s.detailId));
      if (!o) throw new Error('the setup\'s occurrence was not found in the ORK');
      times = { start: o.EventStart, end: o.EventEnd };
    }
    const d = await signin({ action: 'create', token: pm().Token, setup: { ...s, label: weekly ? s.eventName : configText(s) }, ...(weekly ? { weekly: times } : {}) });
    addLog('link-created', null, weekly ? `${s.eventName}, weekly from ${times.start}` : `${configText(s)} until ${new Date(d.expires * 1000).toLocaleString()}`);
    $id('link-weekly').checked = false;
    await renderLinks();
    try { await navigator.clipboard.writeText(joinUrl(d.code)); msg('link-msg', 'Link made and copied: ' + joinUrl(d.code)); }
    catch { msg('link-msg', 'Link made: ' + joinUrl(d.code)); }
  } catch (err) { msg('link-msg', 'Could not make a link: ' + errText(err)); }
};

// Bulk add credits the date/occurrence picked in Maintenance, so a link's requests load only while that matches the link.
const setupKey = s => s.mode === 'event' ? 'event ' + s.detailId : `park ${s.parkId} ${s.date}`;

// A weekly link loads the night of the occurrence picked above, from any occurrence of its event.
async function loadRequests(l) {
  const v = viewSetup();
  if (l.weekly ? !(v.mode === 'event' && Number(v.eventId) === Number(l.setup.eventId)) : setupKey(l.setup) !== setupKey(v)) {
    return msg('link-msg', `That link is for ${l.label}. Change Setup, or the date or occurrence above, to match it first.`);
  }
  try {
    const { requests } = await signin({ action: 'requests', token: pm().Token, code: l.code, night: l.weekly ? v.date : '' });
    if (!requests.length) return msg('link-msg', l.weekly ? `No requests on that link for ${v.date}. Pick that night's occurrence above.` : 'No requests on that link yet.');
    await allClasses();
    bulk = [];
    for (const [i, q] of requests.entries()) {
      msg('link-msg', `Checking ${i + 1} of ${requests.length}…`);
      // The ORK record, not the phone's word, supplies the name, park and waiver flag shown in the table.
      const p = await orkPlayer(q.persona, q.mundaneId);
      bulk.push({
        line: { persona: q.persona, className: q.className },
        results: p ? [p] : [],
        mundaneId: p ? String(q.mundaneId) : '',
        classId: String((classList.find(c => Number(c.ClassId) === Number(q.classId)) || {}).ClassId || ''),
        credits: l.setup.credits,
        status: '',
      });
    }
    renderBulk();
    msg('link-msg');
    msg('bulk-msg', `${requests.length} request${requests.length > 1 ? 's' : ''} loaded from the link. Check each row, then Add all.`);
    $id('b-table').scrollIntoView({ behavior: 'smooth' });
  } catch (err) { msg('link-msg', 'Could not load requests: ' + errText(err)); }
}

// ---------- boot ----------

// The test site writes to the real ORK too, so make it impossible to mistake for production.
if (location.hostname.startsWith('test.')) {
  document.querySelector('header').classList.add('test-site');
  document.title = 'TEST · ' + document.title;
}

(async function boot() {
  if (joinCode) return startJoin();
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
  flushLog();
  resume();
})();
