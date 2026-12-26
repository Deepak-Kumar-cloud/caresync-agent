const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
try { fs.readFileSync('.env', 'utf8').split('\n').forEach((l) => { const m = l.match(/^([A-Z_]+)=(.+)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }); } catch {}
const { db, hospitals, doctors, save, id, reset } = require('./store');
const T = require('./tools');
const agent = require('./agent');

const PIN = process.env.DOCTOR_PIN || '2468';
const doctorSessions = new Set();
const hits = new Map();
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

function limited(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 60000);
  list.push(now); hits.set(key, list);
  return list.length > max;
}

// "Leave now" is decided here from queue position, delay and travel time.
function checkAlerts() {
  for (const d of doctors) {
    T.queueFor(d.id).forEach((a, i) => {
      const p = db.patients[a.patientId];
      if (!p || a.status !== 'waiting' || a.alerted) return;
      const wait = T.waitFor(a, i);
      const travel = T.travelMinutes(p, T.hospital(d.hospitalId));
      if (wait <= travel + 5) {
        a.alerted = true;
        agent.log(p, `Told you to leave: ${wait} min wait, ${travel} min travel`);
        agent.say(p, `🚶 Leave now for ${T.hospital(d.hospitalId).name}. About ${wait} min until your turn and ${travel} min to travel.`);
      }
    });
  }
}

function patientState(p) {
  return {
    name: p.name, messages: p.messages, activity: p.activity.slice(-12).reverse(),
    proposals: db.proposals.filter((x) => x.patientId === p.id && x.status === 'pending'),
    appointments: db.appointments.filter((a) => a.patientId === p.id && !['done', 'cancelled'].includes(a.status)).map((a) => {
      const d = T.doctor(a.doctorId), h = T.hospital(d.hospitalId), pos = T.queueFor(d.id).findIndex((x) => x.id === a.id);
      return { doctor: d.name, hospital: h.name, when: a.type === 'followup' ? T.nice(a.time) : 'Today', status: a.status, ahead: pos < 0 ? null : pos, wait: pos < 0 ? null : T.waitFor(a, pos), travel: T.travelMinutes(p, h), map: `https://www.google.com/maps/search/?api=1&query=${h.lat},${h.lng}` };
    }),
    prescription: T.latestRx(p) || null,
    reservations: db.reservations.filter((r) => r.patientId === p.id).map((r) => ({ at: r.createdAt, items: r.items.map((i) => ({ name: i.name, pharmacy: T.hospital(i.hospitalId).name })) })),
    history: db.prescriptions.filter((r) => r.patientId === p.id).map((r) => ({ at: r.createdAt, doctor: T.doctor(r.doctorId).name, notes: r.notes, medicines: r.medicines })).reverse()
  };
}

async function body(req) {
  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 10000) throw new Error('Too large'); }
  return raw ? JSON.parse(raw) : {};
}
const send = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };

async function api(req, res, url) {
  const b = req.method === 'POST' ? await body(req) : {};
  const route = `${req.method} ${url.pathname}`;
  const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;

  if (route === 'GET /api/info') return send(res, 200, { ai: !!process.env.GEMINI_API_KEY, doctors: doctors.map((d) => ({ ...d, hospital: T.hospital(d.hospitalId).name })) });
  if (route === 'POST /api/patient/join') {
    if (limited('join' + ip, 10)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const token = crypto.randomBytes(24).toString('hex');
    const p = { id: id('p'), token, name: String(b.name || 'Demo patient').slice(0, 40), messages: [], activity: [], location: null };
    db.patients[p.id] = p;
    agent.say(p, `Hi ${p.name}! Tell me what is troubling you, in English or Hinglish.`);
    return send(res, 200, { token });
  }
  if (route === 'POST /api/doctor/login') {
    if (limited('pin' + ip, 6) || limited('pin-all', 30)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    if (String(b.pin) !== PIN) return send(res, 401, { error: 'Wrong PIN' });
    const token = crypto.randomBytes(24).toString('hex'); doctorSessions.add(token);
    return send(res, 200, { token });
  }

  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (url.pathname.startsWith('/api/patient/')) {
    const p = token && Object.values(db.patients).find((x) => x.token === token);
    if (!p) return send(res, 401, { error: 'Session expired' });
    if (route === 'GET /api/patient/state') { checkAlerts(); return send(res, 200, patientState(p)); }
    if (route === 'POST /api/patient/chat') {
      const text = String(b.text || '').trim().slice(0, 500);
      if (!text) return send(res, 400, { error: 'Empty message' });
      if (limited('chat' + p.id, 8)) return send(res, 429, { error: 'Slow down a little.' });
      await agent.serial(p.id, () => agent.chat(p, text));
      return send(res, 200, patientState(p));
    }
    if (route === 'POST /api/patient/decide') {
      const r = T.approve(p, b.id, b.yes === true);
      agent.log(p, `You ${b.yes === true ? 'approved' : 'declined'} a request`);
      agent.say(p, r.message || r.error); checkAlerts();
      return send(res, 200, patientState(p));
    }
    if (route === 'POST /api/patient/location') {
      if (Number.isFinite(b.lat) && Number.isFinite(b.lng)) { p.location = { lat: b.lat, lng: b.lng }; save(); }
      return send(res, 200, { ok: true });
    }
  }

  if (url.pathname.startsWith('/api/doctor/')) {
    if (!doctorSessions.has(token)) return send(res, 401, { error: 'Please log in again' });
    if (route === 'GET /api/doctor/queue') {
      const d = url.searchParams.get('doctorId');
      return send(res, 200, { delay: db.delays[d] || 0, seen: db.appointments.filter((a) => a.doctorId === d && a.status === 'done').map((a) => ({ name: db.patients[a.patientId]?.name, reason: a.reason })).reverse(), queue: T.queueFor(d).map((a) => ({ id: a.id, name: db.patients[a.patientId]?.name, reason: a.reason, status: a.status })) });
    }
    if (route === 'POST /api/doctor/delay') {
      if (!T.doctor(b.doctorId)) return send(res, 400, { error: 'Unknown doctor' });
      const old = db.delays[b.doctorId] || 0; db.delays[b.doctorId] = Math.max(0, Math.min(120, old + (Number(b.minutes) || 0))); if (db.delays[b.doctorId] === old) return send(res, 200, { ok: true });
      T.queueFor(b.doctorId).filter((a) => a.status === 'waiting' && !db.patients[a.patientId]?.bot).forEach((a) => { const p = db.patients[a.patientId]; agent.log(p, 'Your doctor changed the delay'); agent.say(p, `⏱ Your doctor is now running ${db.delays[b.doctorId]} min late. I have updated your timing.`); a.alerted = !!p.bot; });
      save(); checkAlerts();
      return send(res, 200, { ok: true });
    }
    if (route === 'POST /api/doctor/reset') { reset(); return send(res, 200, { ok: true }); }
    const a = db.appointments.find((x) => x.id === b.appointmentId && ['waiting', 'in_consultation'].includes(x.status));
    if (!a) return send(res, 404, { error: 'Appointment is no longer in the queue' });
    const p = db.patients[a.patientId];
    if (route === 'POST /api/doctor/start') {
      a.status = 'in_consultation'; agent.log(p, 'Your consultation started'); agent.say(p, `${T.doctor(a.doctorId).name} is ready for you now.`);
      return send(res, 200, { ok: true });
    }
    if (route === 'POST /api/doctor/complete') {
      const medicines = (Array.isArray(b.medicines) ? b.medicines : []).slice(0, 10).map((m) => ({ name: String(m.name || '').trim().slice(0, 60), timing: String(m.timing || '').slice(0, 80) })).filter((m) => m.name);
      const rx = { id: id('rx'), patientId: p.id, doctorId: a.doctorId, medicines, notes: String(b.notes || '').slice(0, 600), followupDays: Math.max(0, Math.min(180, Math.round(Number(b.followupDays) || 0))), createdAt: Date.now() };
      a.status = 'done'; db.prescriptions.push(rx); save();
      if (!p.bot) agent.emit('consultation_done', p.id, rx); // runs in the background
      checkAlerts();
      return send(res, 200, { ok: true });
    }
  }
  send(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('x-frame-options', 'DENY'); res.setHeader('referrer-policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const root = path.join(__dirname, 'public');
    const file = path.join(root, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e); send(res, 400, { error: 'Bad request' }); }
});
server.listen(process.env.PORT || 3000, () => console.log('CareSync on port ' + (process.env.PORT || 3000)));
