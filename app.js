// Shartiful: all front end. Each event is one JSON text file on textdb.dev.
const DB = 'https://textdb.dev/api/data/shartiful-v1-';
const $app = document.getElementById('app');
const STATUS = { yes: ['👍', 'Going'], maybe: ['🤔', 'Maybe'], no: ['😢', "Can't Go"] };

// ---------- storage ----------
async function load(id) {
  const r = await fetch(DB + id, { cache: 'no-store' });
  const t = await r.text();
  return t.trim() ? JSON.parse(t) : null;
}
async function save(id, ev) {
  const r = await fetch(DB + id, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: ev ? JSON.stringify(ev) : '' });
  if (!r.ok) throw new Error('Save failed (' + r.status + ')');
}
// Shared list of every event (one more text file). Failures here never block the event itself.
async function updateIndex(fn) {
  try { await save('index', fn((await load('index')) || [])); } catch (e) { console.warn('index update failed', e); }
}
// Bug reports live in one more text file, read only by the admin page. Anyone can write that file,
// so anything in it that isn't a list of reports is treated as empty rather than breaking the page.
async function loadBugs() {
  const list = await load('bugs').catch(() => null);
  return Array.isArray(list) ? list.filter(b => b && typeof b === 'object') : [];
}
async function addBug(report) { await save('bugs', [...(await loadBugs()), report]); }
const local = {
  get: k => JSON.parse(localStorage.getItem('shartiful:' + k) || 'null'),
  set: (k, v) => localStorage.setItem('shartiful:' + k, JSON.stringify(v)),
  del: k => localStorage.removeItem('shartiful:' + k),
  // Every event this browser has RSVP'd to: [{ id, token, name, title?, start?, end? }]
  rsvps: () => Object.keys(localStorage).filter(k => k.startsWith('shartiful:rsvp:'))
    .map(k => ({ id: k.slice('shartiful:rsvp:'.length), ...JSON.parse(localStorage.getItem(k) || '{}') })),
};

// ---------- helpers ----------
const rand = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = () => location.href.split('#')[0];
const fmtDate = iso => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// "Fri, Dec 12, 8:00 PM – 11:00 PM", or the full end date when it falls on another day.
function fmtRange(start, end) {
  if (!end) return fmtDate(start);
  const s = new Date(start), e = new Date(end);
  const endStr = s.toDateString() === e.toDateString()
    ? e.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : fmtDate(end);
  return fmtDate(start) + ' – ' + endStr;
}
// Calendar location: "My house, 27 Forest Street", or whichever part the host filled in.
const calPlace = ev => [ev.place, ev.location].filter(Boolean).join(', ');
const going = ev => ev.rsvps.filter(r => r.status === 'yes').length;
const pad = n => String(n).padStart(2, '0');
function localParts(iso) {
  const d = new Date(iso);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
const isPast = ev => calTimes(ev)[1] < new Date();
// ---------- sharing ----------
const inviteText = ev => `You're invited to ${ev.title}, ${fmtDate(ev.start)} at ${ev.link}`;
// Phones (and some browsers) get the system share sheet; after each share, offer to share again so each
// person can get their own message. Without a share sheet: copy the link and offer an email draft.
function shareBox(el, ev) {
  const text = inviteText(ev);
  const mail = 'mailto:?' + new URLSearchParams({ subject: "You're invited to " + ev.title, body: text }).toString().replace(/\+/g, '%20');
  const copyAndMail = async () => {
    let copied = true;
    try { await navigator.clipboard.writeText(ev.link); } catch { copied = false; }
    el.innerHTML = `<span class="muted">${copied ? 'Link copied.' : esc(ev.link)}</span><a class="btn small ghost" href="${mail}">Email</a>`;
  };
  const draw = shared => {
    el.innerHTML = `<button class="small" id="share">${shared ? 'Share again' : 'Share'}</button>` +
      (shared ? '<span class="muted">Sent! Tap Share again to send it to someone else.</span>' : '');
    el.querySelector('#share').onclick = async () => {
      if (!navigator.share) return copyAndMail();
      try { await navigator.share({ text }); draw(true); }
      catch (e) { if (e.name !== 'AbortError') { console.warn('share failed', e); copyAndMail(); } } // cancelled: leave as is
    };
  };
  draw(false);
}

// ---------- calendar ----------
const icsDate = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
// Use the host's end time when there is one; otherwise assume a 2-hour event.
function calTimes(ev) {
  const s = new Date(ev.start);
  const e = ev.end && new Date(ev.end) > s ? new Date(ev.end) : new Date(s.getTime() + 2 * 3600e3);
  return [s, e];
}
function googleCal(ev) {
  const [s, e] = calTimes(ev);
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&' + new URLSearchParams({
    text: ev.title, dates: icsDate(s) + '/' + icsDate(e), details: ev.description + '\n\n' + ev.link, location: calPlace(ev),
  });
}
function downloadIcs(ev) {
  const [s, e] = calTimes(ev);
  const t = x => String(x || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shartiful//EN', 'BEGIN:VEVENT',
    'UID:' + ev.id + '@shartiful', 'DTSTAMP:' + icsDate(new Date()), 'DTSTART:' + icsDate(s), 'DTEND:' + icsDate(e),
    'SUMMARY:' + t(ev.title), 'DESCRIPTION:' + t(ev.description + '\n\n' + ev.link), 'LOCATION:' + t(calPlace(ev)),
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = (ev.title || 'event').replace(/[^\w]+/g, '-') + '.ics';
  a.click();
}

// ---------- views ----------
// One home-page row. ev is the live event, null if it was deleted, undefined if it couldn't be loaded.
function eventRow({ href, saved, ev, status }) {
  const title = ev?.title || saved.title || (ev === null ? 'Cancelled event' : 'Event');
  const when = ev?.start || saved.start;
  const tag = ev === null ? '<span class="tag cancelled">Cancelled</span>'
    : status ? `<span class="tag">${STATUS[status][0]} ${STATUS[status][1]}</span>` : '';
  return `<a class="card row event-row${ev === null ? ' gone' : ''}" href="${href}">
    <div><b>${esc(title)}</b>${when ? `<div class="muted">${fmtRange(when, ev ? ev.end : saved.end)}</div>` : ''}</div>${tag}</a>`;
}
// Upcoming (soonest first), then a Past heading (most recent first). Cancelled events sit with whichever fits their date.
function eventList(heading, rows) {
  if (!rows.length) return '';
  const when = r => r.ev || r.saved;
  const t = r => when(r).start ? new Date(when(r).start).getTime() : 0;
  const past = rows.filter(r => when(r).start && isPast(when(r))).sort((a, b) => t(b) - t(a));
  const upcoming = rows.filter(r => !past.includes(r)).sort((a, b) => t(a) - t(b));
  return `<h2>${heading}</h2>${upcoming.map(eventRow).join('') || '<p class="muted">Nothing coming up.</p>'}` +
    (past.length ? `<h3>Past</h3>${past.map(eventRow).join('')}` : '');
}

async function home() {
  const hosted = local.get('hosted') || [];
  const hostedIds = new Set(hosted.map(m => m.id));
  const joined = local.rsvps().filter(r => !hostedIds.has(r.id));
  const draw = rows => {
    $app.innerHTML = `<h1>Invites</h1>
      ${eventList('Your events', rows.filter(r => r.hosted))}
      ${eventList('Events you signed up for', rows.filter(r => !r.hosted && (r.status || (r.ev === null && r.saved.status))))}`;
  };
  const rows = [...hosted.map(m => ({ hosted: true, href: `#/e/${m.id}/${m.key}`, saved: m })),
    ...joined.map(r => ({ href: `#/e/${r.id}`, saved: r }))];
  // Draw from what this browser remembers, then again once the live events load.
  draw(rows.map(r => ({ ...r, ev: undefined, status: r.saved.status })));
  await Promise.all(rows.map(async r => {
    try { r.ev = await load(r.saved.id); } catch { r.ev = undefined; }
    // Not loaded: trust what we remember. Loaded: use the RSVP on the event (none if you or the host removed it).
    r.status = r.ev ? r.ev.rsvps.find(x => x.token === r.saved.token)?.status : r.ev === undefined ? r.saved.status : undefined;
    if (!r.ev) return;
    // Keep this device's copy current so the list still works next time the events can't be loaded.
    const fresh = { title: r.ev.title, start: r.ev.start, end: r.ev.end };
    if (r.hosted) local.set('hosted', (local.get('hosted') || []).map(m => m.id === r.saved.id ? { ...m, ...fresh } : m));
    else local.set('rsvp:' + r.saved.id, { ...local.get('rsvp:' + r.saved.id), ...fresh, status: r.status });
  }));
  if (location.hash.split('/')[1]) return; // the person moved on while we were loading
  draw(rows);
}

function form(ev = {}) {
  const p = ev.start ? localParts(ev.start) : { date: '', time: '' };
  const pe = ev.end ? localParts(ev.end) : { date: '', time: '' };
  $app.innerHTML = `
    <form id="f">
      <input name="title" class="title-input" placeholder="Untitled Event" value="${esc(ev.title)}" required>
      <label>Flyer</label>
      <div id="flyer"></div>
      <div class="two">
        <div><label>Date</label><input type="date" name="date" value="${p.date}" required></div>
        <div><label>Start time</label><input type="time" name="time" value="${p.time}" required></div>
      </div>
      <div class="two">
        <div><label>End date <span class="muted">(optional)</span></label><input type="date" name="enddate" value="${pe.date}"></div>
        <div><label>End time <span class="muted">(optional)</span></label><input type="time" name="endtime" value="${pe.time}"></div>
      </div>
      <label>Location name <span class="muted">(optional)</span></label><input name="place" placeholder="My house" value="${esc(ev.place)}">
      <label>Address</label><input name="location" placeholder="69420 School St" value="${esc(ev.location)}">
      <label>Spots</label><input type="number" name="cap" min="1" placeholder="Unlimited" value="${ev.cap || ''}">
      <label>Description</label><textarea name="description">${esc(ev.description)}</textarea>
      <p class="actions"><button>${ev.id ? 'Save' : 'Create'}</button>${ev.id ? '<button type="button" class="ghost" id="cancel">Cancel</button>' : ''}</p>
    </form>`;
  const f = $app.querySelector('#f');
  const flyer = flyerEditor($app.querySelector('#flyer'), ev.image || '');
  // End is optional. A time alone means the start day (or the next day if it's before the start).
  const endOf = start => {
    if (!f.endtime.value) return null;
    let end = new Date(`${f.enddate.value || f.date.value}T${f.endtime.value}`);
    if (!f.enddate.value && end <= start) end = new Date(end.getTime() + 864e5);
    return end;
  };
  const check = () => {
    f.endtime.setCustomValidity(f.enddate.value && !f.endtime.value ? 'Add an end time, or clear the end date.' : '');
    const start = new Date(`${f.date.value}T${f.time.value}`), end = endOf(start);
    f.enddate.setCustomValidity(end && end <= start ? 'The end has to be after the start.' : '');
  };
  [f.date, f.time, f.enddate, f.endtime].forEach(i => i.addEventListener('input', check));
  $app.querySelector('#cancel')?.addEventListener('click', route);
  return new Promise(resolve => {
    f.onsubmit = e => {
      e.preventDefault();
      check();
      if (!f.reportValidity()) return;
      f.querySelector('button:not([type])').disabled = true;
      const start = new Date(`${f.date.value}T${f.time.value}`), end = endOf(start);
      resolve({
        title: f.title.value.trim(), description: f.description.value.trim(), place: f.place.value.trim(), location: f.location.value.trim(),
        start: start.toISOString(), end: end ? end.toISOString() : null, cap: parseInt(f.cap.value) || null, image: flyer.get(),
      });
    };
  });
}

async function create() {
  const data = await form();
  const id = rand(10), key = rand(16);
  const ev = { ...data, id, hostHash: await sha(key), rsvps: [], created: new Date().toISOString() };
  try { await save(id, ev); } catch (e) { return fail(e); }
  await updateIndex(l => [...l, { id, title: ev.title, start: ev.start, end: ev.end, created: ev.created }]);
  local.set('hosted', [...(local.get('hosted') || []), { id, key, title: ev.title, start: ev.start, end: ev.end }]);
  location.hash = `#/e/${id}/${key}`;
}

async function show(id, key) {
  $app.innerHTML = '<p class="center muted">Loading…</p>';
  let ev;
  try { ev = await load(id); } catch (e) { return fail(e); }
  if (!ev) { $app.innerHTML = '<h1>Event not found</h1><p class="center"><a href="#/">Home</a></p>'; return; }
  const isHost = key && (await sha(key)) === ev.hostHash;
  ev.link = base() + '#/e/' + id;
  const me = local.get('rsvp:' + id); // { token, name, status, title, start, end }
  const remember = (extra = {}) => local.set('rsvp:' + id, { ...me, ...extra, title: ev.title, start: ev.start, end: ev.end });
  const mine = me && ev.rsvps.find(r => r.token === me.token);
  if (me) remember({ status: mine?.status });
  const full = ev.cap && going(ev) >= ev.cap && mine?.status !== 'yes';
  const counts = Object.keys(STATUS).map(s => [s, ev.rsvps.filter(r => r.status === s)]);

  $app.innerHTML = `
    <h1>${esc(ev.title)}</h1>
    ${ev.image ? `<img class="poster" src="${ev.image}" alt="">` : ''}
    <div class="card">
      <div class="row"><span class="ico">📅</span>${fmtRange(ev.start, ev.end)}</div>
      ${ev.place || ev.location ? `<div class="row"><span class="ico">📍</span><div>${ev.place ? `<b>${esc(ev.place)}</b>` : ''}${ev.place && ev.location ? '<br>' : ''}${ev.location ? `<a href="https://maps.google.com/?q=${encodeURIComponent(ev.location)}" target="_blank">${esc(ev.location)}</a>` : ''}</div></div>` : ''}
      <div class="row"><span class="ico">👥</span>${ev.cap ? `${going(ev)} / ${ev.cap} spots taken` : `${going(ev)} going · unlimited spots`}</div>
      ${ev.description ? `<p class="desc">${esc(ev.description)}</p>` : ''}
      <div class="actions"><a class="btn small ghost" href="${googleCal(ev)}" target="_blank">Google Calendar</a><button class="small ghost" id="ics">Apple / Outlook (.ics)</button></div>
      <div class="actions share" id="sharebox"></div>
    </div>
    <div class="card">
      ${mine ? `<p class="center">You're <b>${STATUS[mine.status][1]}</b>, ${esc(mine.name)}</p>` : `<input id="name" placeholder="Your name" value="${esc(me?.name)}">`}
      <div class="rsvp">${Object.entries(STATUS).map(([s, [emo, label]]) =>
        `<button data-s="${s}" class="${mine?.status === s ? 'on' : ''}" ${s === 'yes' && full ? 'disabled' : ''}><span>${emo}</span>${s === 'yes' && full ? 'Full' : label}</button>`).join('')}</div>
      ${mine ? '<p class="center"><button class="small ghost" id="unrsvp">Remove my RSVP</button></p>' : ''}
    </div>
    ${isHost ? `
    <div class="card">
      <h2 style="margin-top:0">Host controls</h2>
      <p class="muted">Share link</p><div class="link-box">${esc(ev.link)}</div>
      <p class="muted">Your private host link (don't share). Copy this link so you can edit this event in the future.</p><div class="link-box">${esc(ev.link + '/' + key)}</div>
      <div class="actions"><button class="small" id="copy">Copy share link</button><button class="small ghost" id="edit">Edit</button><button class="small danger" id="del">Delete</button></div>
      ${counts.map(([s, list]) => `<h2>${STATUS[s][0]} ${STATUS[s][1]} (${list.length})</h2>
        <ul class="guests">${list.map(r => `<li class="row">${esc(r.name)}<button class="small ghost" data-kick="${r.token}" style="margin-left:auto">Remove</button></li>`).join('') || '<li class="muted">Nobody</li>'}</ul>`).join('')}
    </div>` : `
    <div class="card">${counts.map(([s, list]) => `<div class="row"><span class="ico">${STATUS[s][0]}</span>${list.map(r => esc(r.name)).join(', ') || '<span class="muted">—</span>'}</div>`).join('')}</div>`}`;

  const q = s => $app.querySelector(s);
  q('#ics').onclick = () => downloadIcs(ev);
  shareBox(q('#sharebox'), ev);

  // read-modify-write so we don't clobber RSVPs that came in since page load
  const mutate = async fn => {
    try { const fresh = await load(id); if (!fresh) return show(id, key); fn(fresh); await save(id, fresh); }
    catch (e) { return fail(e); }
    show(id, key);
  };

  $app.querySelectorAll('.rsvp button').forEach(b => b.onclick = () => {
    const name = mine ? mine.name : q('#name').value.trim();
    if (!name) { q('#name').focus(); return; }
    const token = me?.token || rand(12);
    remember({ token, name, status: b.dataset.s });
    mutate(fresh => {
      if (b.dataset.s === 'yes' && fresh.cap && going(fresh) >= fresh.cap && !fresh.rsvps.some(r => r.token === token && r.status === 'yes')) {
        alert('Sorry, it just filled up.'); return;
      }
      fresh.rsvps = fresh.rsvps.filter(r => r.token !== token);
      fresh.rsvps.push({ token, name, status: b.dataset.s, at: new Date().toISOString() });
    });
  });
  q('#unrsvp')?.addEventListener('click', () => mutate(fresh => { fresh.rsvps = fresh.rsvps.filter(r => r.token !== me.token); }));

  if (!isHost) return;
  q('#copy').onclick = () => navigator.clipboard.writeText(ev.link).then(() => q('#copy').textContent = 'Copied');
  $app.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => mutate(fresh => { fresh.rsvps = fresh.rsvps.filter(r => r.token !== b.dataset.kick); }));
  q('#edit').onclick = async () => {
    const data = await form(ev);
    await mutate(fresh => Object.assign(fresh, data));
    await updateIndex(l => l.map(e => e.id === id ? { ...e, title: data.title, start: data.start, end: data.end } : e));
    local.set('hosted', (local.get('hosted') || []).map(m => m.id === id ? { ...m, title: data.title, start: data.start, end: data.end } : m));
  };
  q('#del').onclick = async () => {
    if (!confirm('Delete this event for everyone?')) return;
    try { await save(id, null); } catch (e) { return fail(e); }
    await updateIndex(l => l.filter(e => e.id !== id));
    local.set('hosted', (local.get('hosted') || []).filter(m => m.id !== id));
    location.hash = '#/';
  };
}

function fail(e) { $app.innerHTML = `<h1>Uh oh</h1><p class="center">${esc(e.message)}</p>`; }

async function route() {
  const [, page, id, key] = location.hash.split('/');
  if (page === 'new') create();
  else if (page === 'e' && id) show(id, key);
  else if (page === 'why') why();
  else if (page === 'bug') bugForm();
  else if (page && (await sha(page)) === ADMIN_PATH_HASH) adminGate();
  else home();
}
addEventListener('hashchange', route);
route();

function why() {
  $app.innerHTML = `
    <h1>Why we hate Partiful</h1>
    <p>Two friends named Emily and Ethan were climbing and decided to make a shitty version of Partiful. Why? Well for starters we heard bad things about them.</p>
    <blockquote>At least six of Partiful’s staff members are Palantir alums, including the app’s CEO and CTO, Shreya Murthy and Joy Tao. (Partiful, according to Murthy, is a 25-person company.) Palantir was co-founded by right-wing billionaire Peter Thiel, one of President Donald Trump’s most prominent supporters. <a href="https://www.thecut.com/article/wait-partifuls-founders-worked-at-palantir.html" target="_blank">The Cut</a></blockquote>
    <blockquote>TechCrunch found it was possible for anyone … to access raw user profile photos stored in Partiful’s back-end ... If the user’s photo contained the precise real-world location of where it was taken [as most do in meta-data], anyone else could have also viewed the precise coordinates of where that photo was taken. <a href="https://techcrunch.com/2025/10/04/event-startup-partiful-wasnt-stripping-gps-locations-from-user-uploaded-photos/" target="_blank">TechCrunch</a></blockquote>
    <blockquote>Requiring that people share user data in order to even access an event location makes them extremely dangerous for activist communities; my bet is that they'd hand that sh*t over in a heartbeat if subpoenaed. <a href="https://nyc-noise.com/drone-party" target="_blank">NYC Noise</a></blockquote>
    <p>Even if you didn’t know that Partiful arose straight from the loins and teats of Palantir bros, you might have picked up on the smell of encroaching evil.</p>
    <p>In 2025, Partiful released the audacious and despicable “Crush” feature, which allows you to wage psychological warfare on your friends by sending anonymous “Crushes.” Who do you think you are? Tinder? Now, with a messaging feature and god knows what else coming down the pipeline, it’s apparent that Partiful, like any other social media company, is aiming for world domination. They want to know who you like, what you do, and where you go. Sound familiar?</p>
    <p>All we wanted was to RSVP to a house party without digging out the password manager or supporting data mining operations. Now, with Shartiful, you can.</p>
    <p>Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.</p>
    <p>Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo.</p>
    <img class="poster" src="founders.jpg" alt="Emily and Ethan">`;
}

function bugForm() {
  $app.innerHTML = `
    <h1>Report a bug</h1>
    <form id="bug" class="card">
      <label>Name <span class="muted">(optional)</span></label><input name="name" autocomplete="name" maxlength="100">
      <label>Email <span class="muted">(optional)</span></label><input name="email" type="email" autocomplete="email" maxlength="200">
      <p class="muted hint">Reports are saved where anyone could find them, so only leave an email you don't mind being public.</p>
      <label>What happened, or what feature do you want?</label>
      <textarea name="text" maxlength="5000" placeholder="What you were doing, what you expected, and what happened instead. Or the feature you want and why." required></textarea>
      <p class="actions"><button>Send</button></p>
    </form>`;
  const f = $app.querySelector('#bug');
  f.onsubmit = async e => {
    e.preventDefault();
    if (!f.text.value.trim()) { f.text.value = ''; f.reportValidity(); return; }
    f.querySelector('button').disabled = true;
    const report = { id: rand(8), name: f.name.value.trim(), email: f.email.value.trim(), text: f.text.value.trim(), at: new Date().toISOString() };
    try { await addBug(report); } catch (e) { return fail(e); }
    $app.innerHTML = `<h1>Thanks!</h1>
      <p class="center">Thank you for the bug request. Most likely, that bug was actually a feature. Hope you enjoy this silly website.</p>
      <p class="center"><button class="small ghost" id="again">Report another</button> <a href="#/">Home</a></p>`;
    $app.querySelector('#again').onclick = bugForm;
  };
}

// Admin lives at an unlisted address; only hashes are stored here, never the address or login.
const ADMIN_PATH_HASH = '3e7f5ebba11f8935af35797b4b7c32fe2d23de4251c1e3f60e00491f969e6b0a';
const ADMIN_LOGIN_HASH = '67e561dff90303bca31ec48aa590b3f10fe43ae5b5b256fa215b0eae1a898e6c';
function adminGate() {
  if (sessionStorage.getItem('shartiful:admin') === ADMIN_LOGIN_HASH) return admin();
  $app.innerHTML = `
    <h1>Admin</h1>
    <form id="login" class="card">
      <label>Username</label><input name="user" autocomplete="username" required>
      <label>Password</label><input name="pw" type="password" autocomplete="current-password" required>
      <p class="actions"><button>Log in</button></p>
      <p class="muted" id="err" hidden>Wrong username or password.</p>
    </form>`;
  const f = $app.querySelector('#login');
  f.onsubmit = async e => {
    e.preventDefault();
    const h = await sha(`shartiful-admin-v1:${f.user.value.trim()}:${f.pw.value}`);
    if (h !== ADMIN_LOGIN_HASH) { $app.querySelector('#err').hidden = false; return; }
    sessionStorage.setItem('shartiful:admin', h);
    admin();
  };
}

async function admin() {
  $app.innerHTML = '<p class="center muted">Loading…</p>';
  let list, bugs;
  try { [list, bugs] = await Promise.all([load('index'), loadBugs()]); list = list || []; } catch (e) { return fail(e); }
  bugs.reverse();
  const events = await Promise.all(list.map(m => load(m.id).catch(() => null).then(ev => ({ ...m, ev }))));
  $app.innerHTML = `
    <h1>Admin</h1>
    <p class="center muted">${events.length} event${events.length === 1 ? '' : 's'}</p>
    ${events.map(({ id, title, ev }) => `
      <div class="card">
        <div class="row"><b><a href="#/e/${id}">${esc(ev?.title || title)}</a></b><button class="small danger" data-del="${id}" style="margin-left:auto">Delete</button></div>
        ${ev ? `
        <div class="muted">${fmtRange(ev.start, ev.end)}${calPlace(ev) ? ' · ' + esc(calPlace(ev)) : ''} · ${going(ev)}${ev.cap ? ' / ' + ev.cap : ''} going</div>
        ${Object.entries(STATUS).map(([s, [emo]]) => `<div class="row"><span class="ico">${emo}</span>${ev.rsvps.filter(r => r.status === s).map(r => esc(r.name)).join(', ') || '<span class="muted">—</span>'}</div>`).join('')}
        <div class="actions"><a class="btn small ghost" href="${DB + id}" target="_blank">Raw JSON</a></div>`
        : '<div class="muted">Missing (already deleted)</div>'}
      </div>`).join('')}
    <h2>Bug reports (${bugs.length})</h2>
    ${bugs.map(b => `
      <div class="card">
        <div class="muted">${fmtDate(b.at)} · ${esc(b.name) || 'Anonymous'}${b.email ? ` · <a href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : ''}</div>
        <p class="desc">${esc(b.text)}</p>
      </div>`).join('') || '<p class="muted">None yet.</p>'}`;
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this event for everyone?')) return;
    try { await save(b.dataset.del, null); } catch (e) { return fail(e); }
    await updateIndex(l => l.filter(e => e.id !== b.dataset.del));
    admin();
  });
}
