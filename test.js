// End-to-end run of the demo flow in backup-rules mode.
const { spawn } = require('child_process');
const assert = require('assert');
const os = require('os');
const path = require('path');
const base = 'http://localhost:3999/api/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (p, body, token) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

(async () => {
  const server = spawn('node', ['server.js'], { env: { ...process.env, PORT: 3999, GEMINI_API_KEY: '', DOCTOR_PIN: '2468', DATA_FILE: path.join(os.tmpdir(), `cs-test-${Date.now()}.json`) }, stdio: 'inherit' });
  try {
    await sleep(700);
    const { token: p } = await call('patient/join', { name: 'Test' });
    let s = await call('patient/chat', { text: '2 din se bukhar aur sar dard hai' }, p);
    assert.equal(s.proposals[0].type, 'booking'); assert.equal(s.appointments.length, 0, 'nothing booked before approval');
    s = await call('patient/decide', { id: s.proposals[0].id, yes: true }, p);
    assert.equal(s.appointments.length, 1); assert(!s.messages.some((m) => m.text.includes('Leave now')), 'four people ahead, too early to leave');
    assert.equal((await call('doctor/queue?doctorId=d1', null, p)).status, 401, 'patient cannot open doctor portal');
    const { token: d } = await call('doctor/login', { pin: '2468' });
    let q = (await call('doctor/queue?doctorId=d1', null, d)).queue;
    await call('doctor/complete', { appointmentId: q[0].id, medicines: [] }, d);
    s = await call('patient/state', null, p);
    assert(s.messages.some((m) => m.text.includes('Leave now')), 'alert after queue moves');
    await call('doctor/delay', { doctorId: 'd1', minutes: 15 }, d);
    const a = q.find((x) => x.name === 'Test');
    await call('doctor/complete', { appointmentId: a.id, medicines: [{ name: 'Paracetamol', timing: 'twice a day' }], notes: 'Take it for 3 days. Come back after 5 days.' }, d);
    await sleep(500);
    s = await call('patient/state', null, p);
    assert.deepEqual(s.proposals.map((x) => x.type).sort(), ['followup', 'reservation']);
    assert(s.proposals.find((x) => x.type === 'followup').detail.includes('after 5 days'), 'follow-up date, not medicine duration');
    for (const x of s.proposals) s = await call('patient/decide', { id: x.id, yes: true }, p);
    assert.equal(s.proposals.length, 0); assert.equal(s.appointments.length, 1);
    s = await call('patient/chat', { text: 'I have chest pain' }, p);
    assert(s.messages.at(-1).text.includes('112')); assert.equal(s.proposals.length, 0);
    s = await call('patient/chat', { text: 'There is pain in my chest' }, p);
    assert(s.messages.at(-1).text.includes('112'), 'chest wording'); assert.equal(s.proposals.length, 0);
    s = await call('patient/chat', { text: 'I think it is a heart attack' }, p);
    assert(s.messages.at(-1).text.includes('112'), 'heart attack wording');
    await call('doctor/reset', {}, d);
    assert.equal((await call('doctor/queue?doctorId=d1', null, d)).queue.length, 4, 'reset restores sample queue');
    process.env.DATA_FILE = path.join(os.tmpdir(), `cs-unit-${Date.now()}.json`);
    const { db } = require('./store'); const T = require('./tools');
    db.appointments.push({ id: 'f', patientId: 'x', doctorId: 'd5', time: new Date().toISOString(), status: 'scheduled', type: 'followup', createdAt: 1 });
    assert.equal(T.queueFor('d5')[0].status, 'waiting', 'follow-up joins queue on its day');
    console.log('ALL CHECKS PASSED');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { server.kill(); }
})();
