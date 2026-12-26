const app = document.getElementById('app');
const mem = {};
const store = {
  get: (k) => { try { return localStorage.getItem(k) ?? mem[k]; } catch { return mem[k]; } },
  set: (k, v) => { mem[k] = v; try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
};
let info = { doctors: [], ai: false }, timer, view = 0;

// Elements are built with textContent only, so typed text is never run as HTML.
function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat().filter((k) => k || k === 0));
  return e;
}
const div = (cls, ...kids) => h('div', { className: cls }, ...kids);
const btn = (label, onclick, cls = '') => h('button', { className: 'btn ' + cls, onclick }, label);
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', chat: 'M4 5h16v11H9l-5 4z', cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  pill: 'M8 20a4.5 4.5 0 01-4-7l8-8a4.5 4.5 0 016 6l-8 8a4.5 4.5 0 01-2 1zM9 9l6 6', user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  send: 'M4 12l16-8-6 16-3-6z', mic: 'M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3', chart: 'M5 20V11M12 20V4M19 20v-6'
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg'); s.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}
function toast(text) { const t = div('toast', text); t.role = 'status'; document.body.append(t); setTimeout(() => t.remove(), 3000); }
async function call(path, body, token) {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
  return data;
}
function stop() { clearTimeout(timer); view++; }
function poll(fn) {
  const mine = view;
  const tick = async () => { try { await fn(); } catch (e) { if (e.status === 401) { store.set('token', null); return welcome(); } toast('Connection problem. Retrying.'); } if (mine === view) timer = setTimeout(tick, 3000); };
  tick();
}
const logout = () => { store.set('token', null); welcome(); };
const header = (title, sub) => div('head', h('h1', {}, title), h('p', {}, sub), h('span', { className: 'pill ' + (info.ai ? 'on' : '') }, info.ai ? '● AI agent on' : '● Backup rules mode'));
const empty = (title, text, action) => div('card empty', h('b', {}, title), h('p', { className: 'mute' }, text), action);
const avatar = (name) => div('avatar', name.replace('Dr. ', '').replace(' (sample)', '').split(' ').slice(0, 2).map((w) => w[0]).join(''));

function welcome() {
  stop();
  const step = (title, text) => h('li', {}, h('b', {}, title), h('span', {}, text));
  app.replaceChildren(
    div('hero', div('brand', '✚ CareSync'), h('h1', {}, 'Book once. Your whole visit stays on track.'), h('p', {}, 'CareSync watches the queue, tells you when to leave, and lines up medicines and follow-up. You approve every booking.')),
    div('page', h('ol', { className: 'line' }, step('Say what is wrong', 'In English or Hinglish'), step('Leave when it is time', 'Wait at home while the queue moves'), step('Wrap up the visit', 'Medicines and follow-up wait for your yes')),
      btn('Try it as a patient', () => signIn('patient')), btn('Open the doctor portal', () => signIn('doctor'), 'alt'),
      h('p', { className: 'mute center' }, 'Prototype with fictional hospitals and doctors. Not for medical use.')));
}

function signIn(role) {
  const isDoc = role === 'doctor';
  const input = h('input', isDoc ? { placeholder: 'Doctor PIN', type: 'password', inputMode: 'numeric' } : { placeholder: 'Your name (a made-up one is fine)', maxLength: 40 });
  const go = async () => {
    try { const r = await call(isDoc ? 'doctor/login' : 'patient/join', isDoc ? { pin: input.value } : { name: input.value }); store.set('role', role); store.set('token', r.token); start(); }
    catch (e) { toast(e.message); }
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  app.replaceChildren(header(isDoc ? 'Hospital portal' : 'Welcome', isDoc ? 'Enter your PIN to open the queue' : 'What should we call you?'),
    div('page', div('card', input, btn('Continue', go)), btn('Back', welcome, 'alt')));
}

function shell(tabs, onTab) {
  const screen = h('div'), badges = {};
  const nav = h('nav', {}, ...tabs.map(([key, label, ic]) => { badges[key] = h('i'); return h('button', { id: 'tab-' + key, onclick: () => onTab(key) }, icon(ic), h('span', {}, label), badges[key]); }));
  app.replaceChildren(screen, nav);
  return { screen, badges, select: (k) => nav.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.id === 'tab-' + k)) };
}

function patient() {
  const token = store.get('token');
  let s, tab = 'home', last = '', seenMessages = 0;
  const ui = shell([['home', 'Home', 'home'], ['chat', 'Assistant', 'chat'], ['visits', 'Visits', 'cal'], ['meds', 'Medicines', 'pill'], ['profile', 'Profile', 'user']], (k) => go(k));

  // The chat box is created once, so live updates never interrupt typing.
  const input = h('input', { placeholder: 'Type your message', ariaLabel: 'Message', maxLength: 500 });
  const sendBtn = h('button', { className: 'round', ariaLabel: 'Send', onclick: () => send() }, icon('send'));
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = Speech && h('button', { className: 'round soft', ariaLabel: 'Speak', onclick: () => { const r = new Speech(); r.lang = 'en-IN'; r.onresult = (e) => { input.value = e.results[0][0].transcript; }; r.start(); } }, icon('mic'));
  const composer = div('composer', mic, input, sendBtn);
  input.onkeydown = (e) => { if (e.key === 'Enter') send(); };

  async function send(preset) {
    const text = (preset || input.value).trim(); if (!text || sendBtn.disabled) return;
    input.value = ''; sendBtn.disabled = true; app.classList.add('thinking'); if (s) { s = { ...s, messages: [...s.messages, { from: 'you', text, at: 0 }] }; last = ''; } tab = 'chat'; draw();
    try { update(await call('patient/chat', { text }, token)); } catch (e) { input.value = text; toast(e.message); }
    sendBtn.disabled = false; app.classList.remove('thinking');
  }
  const approvals = () => s.proposals.map((p) => div('card ask', h('small', {}, 'Needs your approval'), h('b', {}, p.title), h('p', { className: 'mute' }, p.detail),
    div('row', ...[[true, 'Approve', ''], [false, 'Not now', 'alt']].map(([yes, label, cls]) => btn(label, async (e) => { e.target.disabled = true; try { update(await call('patient/decide', { id: p.id, yes }, token)); } catch (err) { toast(err.message); } }, cls)))));

  function journey() {
    const booked = s.appointments.some((a) => a.status !== 'scheduled') || s.history.length;
    const done = [booked, s.history.length, s.reservations.length, s.appointments.some((a) => a.when !== 'Today')];
    const current = done.findIndex((d) => !d);
    return div('card', h('b', {}, 'Your care journey'), div('steps', ...['Book', 'Consult', 'Medicines', 'Follow-up'].map((label, i) => div('step' + (done[i] ? ' done' : i === current ? ' now' : ''), h('i', {}, done[i] ? '✓' : i + 1), h('span', {}, label)))));
  }
  function live(a) {
    const soon = a.wait <= a.travel + 5;
    const ring = div('ring', div('', h('b', {}, a.status === 'in_consultation' ? 'Now' : a.wait), a.status !== 'in_consultation' && h('small', {}, 'min wait')));
    ring.style.setProperty('--p', Math.max(8, 100 - a.wait * 2));
    return div('card live', ring, div('', h('b', {}, a.doctor), h('p', { className: 'mute' }, a.hospital),
      h('p', {}, a.status === 'in_consultation' ? 'It is your turn' : `${a.ahead} ahead · ${a.travel} min travel`),
      a.status === 'waiting' && h('span', { className: 'chip ' + (soon ? 'warn' : '') }, soon ? 'Leave now' : 'You can wait at home'),
      h('a', { href: a.map, target: '_blank', rel: 'noopener' }, ' Directions')));
  }

  const screens = {
    home: () => {
      const active = s.appointments.filter((a) => a.wait != null);
      return [header(`Hi, ${s.name}`, 'How are you feeling today?'), div('page',
        ...approvals(), ...active.map(live),
        s.activity.length > 0 && div('card', h('b', {}, 'CareSync at work'), ...s.activity.slice(0, 3).map((a) => div('act', h('span', {}, a.text), h('small', {}, new Date(a.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))))),
        !active.length && !s.history.length && empty('No visit yet', 'Tell the assistant what is troubling you.', btn('Start a chat', () => go('chat'))),
        journey(),
        div('grid', ...[['Fever or headache', 'I have fever and headache'], ['Skin problem', 'I have a skin rash'], ['Joint or back pain', 'I have knee pain'], ['Ear, nose, throat', 'My throat hurts']].map(([label, text]) => btn(label, () => send(text), 'tile'))),
        h('a', { className: 'sos', href: 'tel:112' }, 'Emergency? Call 112'))];
    },
    chat: () => [header('Assistant', 'It asks, proposes, and waits for your yes'), div('page chat', ...s.messages.map((m) => div('msg ' + m.from, m.text)), div('msg agent typing', 'Working on it…'), ...approvals()), composer],
    visits: () => [header('Visits', 'Upcoming and past consultations'), div('page',
      h('h2', {}, 'Upcoming'), ...(s.appointments.length ? s.appointments.map((a) => div('card person', avatar(a.doctor), div('', h('b', {}, a.doctor), h('p', { className: 'mute' }, `${a.when} · ${a.hospital}`)))) : [empty('Nothing booked', 'Your appointments will show here.')]),
      h('h2', {}, 'Past'), ...(s.history.length ? s.history.map((v) => div('card person', avatar(v.doctor), div('', h('b', {}, v.doctor), h('p', { className: 'mute' }, new Date(v.at).toLocaleDateString()), v.notes && h('p', {}, v.notes)))) : [empty('No history', 'Completed visits will show here.')]))],
    meds: () => {
      const rx = s.prescription, day = new Date().toDateString();
      const tick = (m) => {
        const key = `taken-${rx.id}-${day}-${m.name}`;
        const box = h('input', { type: 'checkbox', checked: store.get(key) === '1', onchange: () => store.set(key, box.checked ? '1' : null) });
        return h('label', { className: 'card med' }, div('', h('b', {}, m.name), h('p', { className: 'mute' }, m.timing || 'As your doctor said')), box);
      };
      return [header('Medicines', 'Only what your doctor prescribed'), div('page', ...approvals(),
        ...(rx && rx.medicines.length ? [h('h2', {}, 'Tick when taken today'), ...rx.medicines.map(tick)] : [empty('No prescription yet', 'It appears after your consultation.')]),
        s.reservations.length > 0 && h('h2', {}, 'Reserved for pickup'), ...s.reservations.map((r) => div('card', ...r.items.map((i) => h('p', {}, `✓ ${i.name} · ${i.pharmacy}`)))))];
    },
    profile: () => [header(s.name, 'Demo patient'), div('page',
      div('card', h('b', {}, 'Travel time'), h('p', { className: 'mute' }, 'Share location for a better estimate. It is not live traffic.'), btn('Use my location', () => navigator.geolocation?.getCurrentPosition(async (p) => { await call('patient/location', { lat: p.coords.latitude, lng: p.coords.longitude }, token); toast('Location saved'); }, () => toast('Location not allowed')), 'alt')),
      h('h2', {}, 'What the agent did'), div('card timeline', ...(s.activity.length ? s.activity.map((a) => div('', h('small', {}, new Date(a.at).toLocaleTimeString()), h('p', {}, a.text))) : [h('p', { className: 'mute' }, 'No actions yet.')])),
      btn('Log out', logout, 'alt'))]
  };

  function draw() {
    if (!s) return;
    ui.screen.replaceChildren(...screens[tab]().filter(Boolean));
    ui.select(tab);
    ui.badges.home.className = s.proposals.length ? 'dot' : '';
    ui.badges.chat.className = tab !== 'chat' && s.messages.at(-1)?.at > seenMessages ? 'dot' : '';
    if (tab === 'chat') { seenMessages = s.messages.at(-1)?.at || seenMessages; window.scrollTo(0, document.body.scrollHeight); }
  }
  function go(k) { const typing = tab === k && k === 'chat'; tab = k; if (!typing) { draw(); if (k !== 'chat') window.scrollTo(0, 0); } }
  function update(next) {
    const json = JSON.stringify(next); if (json === last) return;
    const fresh = s && next.messages.at(-1)?.at > s.messages.at(-1)?.at;
    const focused = document.activeElement === input;
    last = json; s = next; draw();
    if (focused) input.focus();
    if (fresh) { navigator.vibrate?.(80); if (tab !== 'chat') toast('New update from your assistant'); }
  }
  poll(async () => update(await call('patient/state', null, token)));
}

function doctorView() {
  const token = store.get('token');
  let s, tab = 'queue', last = '', consulting = null;
  const ui = shell([['queue', 'Queue', 'home'], ['summary', 'Today', 'chart']], (k) => { consulting = null; tab = k; draw(); });
  const pick = h('select', { ariaLabel: 'Doctor', onchange: () => { last = ''; consulting = null; refresh(); } }, ...info.doctors.map((d) => h('option', { value: d.id }, `${d.name} · ${d.specialty}`)));
  const act = async (path, body) => { try { await call('doctor/' + path, body, token); last = ''; await refresh(); return true; } catch (e) { toast(e.message); return false; } };

  function consult(a) {
    consulting = a;
    const rows = div('');
    const addRow = () => {
      const name = h('input', { placeholder: 'Medicine' }); name.setAttribute('list', 'medlist'); // "list" cannot be set as a property
      rows.append(div('medrow', name, h('input', { placeholder: 'Timing, e.g. twice a day' })));
    };
    addRow();
    const notes = h('textarea', { rows: 3, placeholder: 'Advice for the patient' });
    const days = h('input', { type: 'number', min: 0, max: 180, placeholder: 'Days (optional)' });
    ui.screen.replaceChildren(header(a.name, a.reason), div('page',
      h('datalist', { id: 'medlist' }, ...['Paracetamol', 'Cetirizine', 'ORS', 'Ibuprofen', 'Pantoprazole', 'Amoxicillin'].map((value) => h('option', { value }))),
      div('card', h('b', {}, 'Prescription'), rows, btn('+ Add medicine', addRow, 'alt')),
      div('card', h('b', {}, 'Notes'), notes),
      div('card', h('b', {}, 'Follow-up after'), div('row', ...[3, 5, 7, 14].map((n) => btn(`${n}d`, () => { days.value = n; }, 'alt'))), days),
      btn('Finish and send to patient', async (e) => {
        e.target.disabled = true;
        const medicines = [...rows.children].map((r) => ({ name: r.children[0].value, timing: r.children[1].value }));
        if (await act('complete', { appointmentId: a.id, medicines, notes: notes.value, followupDays: days.value })) { consulting = null; toast('Sent to the patient.'); draw(); } else e.target.disabled = false;
      }),
      btn('Back to queue', () => { consulting = null; draw(); }, 'alt')));
    window.scrollTo(0, 0);
  }

  function draw() {
    if (!s || consulting) return;
    ui.select(tab);
    const stat = (n, label) => div('card stat', h('b', {}, n), h('span', { className: 'mute' }, label));
    const stats = div('grid three', stat(s.queue.length, 'Waiting'), stat(s.seen.length, 'Seen'), stat(s.delay + 'm', 'Delay'));
    if (tab === 'queue') ui.screen.replaceChildren(header('Live queue', 'Your actions update patients instantly'), div('page', pick, stats,
      div('row', btn('+15 min delay', () => act('delay', { doctorId: pick.value, minutes: 15 }), 'alt'), btn('−15 min', () => act('delay', { doctorId: pick.value, minutes: -15 }), 'alt')),
      ...(s.queue.length ? s.queue.map((a, i) => div(i ? 'card' : 'card next', div('person', avatar(a.name), div('', h('b', {}, a.name), h('p', { className: 'mute' }, a.reason)), h('span', { className: 'chip' }, i === 0 ? 'Next' : '#' + (i + 1))),
        btn(a.status === 'waiting' ? 'Start consultation' : 'Write prescription', async () => { if (a.status === 'waiting' && !(await act('start', { appointmentId: a.id }))) return; consult(a); }, i ? 'alt' : ''))) : [empty('Queue is clear', 'New bookings appear here on their own.')])));
    else ui.screen.replaceChildren(header('Today', 'Summary for this doctor'), div('page', pick, stats, h('h2', {}, 'Patients seen'),
      ...(s.seen.length ? s.seen.map((a) => div('card person', avatar(a.name), div('', h('b', {}, a.name), h('p', { className: 'mute' }, a.reason)))) : [empty('No one yet', 'Completed consultations appear here.')]), btn('Reset demo data', () => { if (confirm('Reset the demo? All patients and bookings will be erased.')) act('reset', {}); }, 'alt'), btn('Log out', logout, 'alt')));
  }
  async function refresh() {
    const next = await call('doctor/queue?doctorId=' + pick.value, null, token);
    const json = JSON.stringify(next); if (json === last) return; last = json; s = next; draw();
  }
  poll(refresh);
}

function start() {
  stop();
  if (!store.get('token')) return welcome();
  store.get('role') === 'doctor' ? doctorView() : patient();
}
call('info').then((i) => { info = i; start(); }).catch(() => { app.textContent = 'Cannot reach the server. Reload in a minute.'; });
