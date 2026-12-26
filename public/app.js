const app = document.getElementById('app');
const exit = document.getElementById('exit');
const mem = {};
const store = {
  get: (k) => { try { return localStorage.getItem(k) ?? mem[k]; } catch { return mem[k]; } },
  set: (k, v) => { mem[k] = v; try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
};
let info = { doctors: [] }, timer, view = 0, lastJson = '';

// Builds elements with textContent only, so patient and doctor text is never run as HTML.
function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat().filter((k) => k || k === 0));
  return e;
}
async function call(path, body, token) {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
  return data;
}
function stop() { clearTimeout(timer); view++; lastJson = ''; }
function poll(fn) {
  const mine = view;
  const tick = async () => { try { await fn(); } catch (e) { if (e.status === 401) { store.set('token', null); return home(); } } if (mine === view) timer = setTimeout(tick, 3000); };
  tick();
}

function home() {
  stop(); exit.hidden = true;
  const name = h('input', { placeholder: 'Your name (use a fake one)', maxLength: 40 });
  const pin = h('input', { placeholder: 'Doctor PIN', type: 'password', inputMode: 'numeric' });
  const join = async (role, fn) => { try { const r = await fn(); store.set('role', role); store.set('token', r.token); start(); } catch (e) { alert(e.message); } };
  app.replaceChildren(
    h('div', { className: 'card' }, h('b', {}, 'I am a patient'), name, h('button', { onclick: () => join('patient', () => call('patient/join', { name: name.value })) }, 'Start')),
    h('div', { className: 'card' }, h('b', {}, 'I am a doctor'), pin, h('button', { className: 'alt', onclick: () => join('doctor', () => call('doctor/login', { pin: pin.value })) }, 'Open hospital portal')),
    h('p', { className: 'mute' }, 'Demo only. All hospitals and doctors are fictional. Do not enter real medical details. In an emergency call 112.'));
}

function patient() {
  const token = store.get('token');
  const top = h('div'), chat = h('div'), bottom = h('div');
  const input = h('input', { placeholder: 'e.g. 2 din se bukhar hai', maxLength: 500 });
  const sendBtn = h('button', { ariaLabel: 'Send' }, '➤');
  let count = 0;
  const show = (s) => {
    const json = JSON.stringify(s);
    if (json === lastJson) return;
    lastJson = json;
    top.replaceChildren(...s.appointments.map((a) => h('div', { className: 'card' },
      h('b', {}, `${a.doctor} · ${a.when}`), h('div', { className: 'mute' }, a.hospital),
      a.wait != null && h('div', { className: 'big' }, a.status === 'in_consultation' ? 'Your turn' : `~${a.wait} min`),
      a.wait != null && h('small', {}, `${a.ahead} ahead · about ${a.travel} min travel (estimate) · `),
      h('a', { href: a.map, target: '_blank', rel: 'noopener' }, 'Map'))));
    chat.replaceChildren(...s.messages.map((m) => h('div', { className: 'msg ' + m.from }, m.text)));
    const rx = s.prescription;
    bottom.replaceChildren(
      ...s.proposals.map((p) => h('div', { className: 'card ask' }, h('b', {}, p.title), h('div', { className: 'mute' }, p.detail),
        h('div', { className: 'row' }, ...[[true, 'Approve', ''], [false, 'Not now', 'alt']].map(([yes, label, cls]) => h('button', { className: cls, onclick: async (e) => { e.target.disabled = true; show(await call('patient/decide', { id: p.id, yes }, token)); } }, label))))),
      rx && h('div', { className: 'card' }, h('b', {}, '℞ Prescription'), ...rx.medicines.map((m) => h('div', {}, `${m.name} · ${m.timing}`)), rx.notes && h('small', {}, rx.notes)) || '',
      h('details', { open: true }, h('summary', {}, 'What the agent did'), ...s.activity.map((a) => h('div', {}, h('small', {}, `${new Date(a.at).toLocaleTimeString()}  ${a.text}`)))));
    if (s.messages.length + s.proposals.length !== count) { count = s.messages.length + s.proposals.length; const last = s.proposals.length ? bottom.firstChild : chat.lastChild; last?.scrollIntoView({ block: 'center', behavior: 'smooth' }); navigator.vibrate?.(80); }
  };
  const send = async () => {
    const text = input.value.trim(); if (!text || sendBtn.disabled) return;
    input.value = ''; sendBtn.disabled = true; sendBtn.textContent = '…';
    try { show(await call('patient/chat', { text }, token)); } catch (e) { input.value = text; alert(e.message); }
    sendBtn.disabled = false; sendBtn.textContent = '➤';
  };
  sendBtn.onclick = send; input.onkeydown = (e) => e.key === 'Enter' && send();
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = Speech && h('button', { className: 'alt', ariaLabel: 'Speak', onclick: () => { const r = new Speech(); r.lang = 'en-IN'; r.onresult = (e) => { input.value = e.results[0][0].transcript; }; r.start(); } }, '🎤');
  const loc = h('button', { className: 'alt', onclick: () => navigator.geolocation?.getCurrentPosition(async (p) => { await call('patient/location', { lat: p.coords.latitude, lng: p.coords.longitude }, token); loc.textContent = '📍 Location on'; }) }, '📍 Use my location (optional)');
  app.replaceChildren(top, loc, chat, bottom, h('div', { className: 'bar' }, mic || '', input, sendBtn));
  poll(async () => show(await call('patient/state', null, token)));
}

function doctorView() {
  const token = store.get('token');
  const pick = h('select', {}, ...info.doctors.map((d) => h('option', { value: d.id }, `${d.name} · ${d.specialty} · ${d.hospital}`)));
  const list = h('div'), form = h('div'), delay = h('small');
  const act = async (path, body) => { try { await call('doctor/' + path, body, token); lastJson = ''; await refresh(); } catch (e) { alert(e.message); } };
  const consult = (a) => {
    const meds = h('textarea', { rows: 3, placeholder: 'One medicine per line: name, timing\nParacetamol, twice a day for 3 days' });
    const notes = h('textarea', { rows: 3, placeholder: 'Notes, e.g. Rest and fluids. Come back after 5 days.' });
    const days = h('input', { type: 'number', min: 0, max: 180, placeholder: 'Follow-up after how many days? (optional)' });
    form.replaceChildren(h('div', { className: 'card ask' }, h('b', {}, `Consultation: ${a.name}`), meds, notes, days,
      h('button', { onclick: async () => { await act('complete', { appointmentId: a.id, medicines: meds.value.split('\n').map((l) => { const [name, ...rest] = l.split(','); return { name, timing: rest.join(',').trim() }; }), notes: notes.value, followupDays: days.value }); form.replaceChildren(); } }, 'Finish and send to patient')));
    form.scrollIntoView({ behavior: 'smooth' });
  };
  const refresh = async () => {
    const s = await call('doctor/queue?doctorId=' + pick.value, null, token);
    const json = JSON.stringify(s); if (json === lastJson) return; lastJson = json;
    delay.textContent = s.delay ? `Running ${s.delay} min late` : 'On time';
    list.replaceChildren(...(s.queue.length ? s.queue.map((a, i) => h('div', { className: 'card' }, h('b', {}, `${i + 1}. ${a.name}`), h('div', { className: 'mute' }, a.reason),
      h('button', { onclick: async () => { if (a.status === 'waiting') await act('start', { appointmentId: a.id }); consult(a); } }, a.status === 'waiting' ? 'Start consultation' : 'Write prescription'))) : [h('p', { className: 'mute' }, 'No patients waiting. Book one from the patient phone.')]));
  };
  pick.onchange = () => { lastJson = ''; form.replaceChildren(); refresh(); };
  app.replaceChildren(pick, h('h2', {}, 'LIVE QUEUE'), delay, h('div', { className: 'row' }, h('button', { className: 'alt', onclick: () => act('delay', { doctorId: pick.value, minutes: 15 }) }, '+15 min delay'), h('button', { className: 'alt', onclick: () => act('delay', { doctorId: pick.value, minutes: -15 }) }, '−15 min')), list, form);
  poll(refresh);
}

function start() {
  stop();
  if (!store.get('token')) return home();
  exit.hidden = false;
  store.get('role') === 'doctor' ? doctorView() : patient();
}
exit.onclick = () => { store.set('token', null); home(); };
call('info').then((i) => { info = i; document.getElementById('mode').textContent = i.ai ? 'AI agent on' : 'Backup rules mode'; start(); }).catch(() => { app.textContent = 'Cannot reach the server. Reload in a minute.'; });
