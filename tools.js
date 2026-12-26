// Every action the agent can take. Anything that commits the patient to something
// only creates a proposal; it runs when the patient taps Approve.
const { db, hospitals, doctors, inventory, save, id } = require('./store');
const TZ = 'Asia/Kolkata';
const MIN_PER_PATIENT = 8;

const dayKey = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: TZ });
const nice = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const hospital = (hid) => hospitals.find((h) => h.id === hid);
const doctor = (did) => doctors.find((d) => d.id === did);

function km(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const s = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
}
// Travel time is an estimate, not live traffic.
function travelMinutes(patient, h) {
  if (patient.location) { const d = km(patient.location, h); if (d < 100) return Math.round(8 + d * 3); }
  return h.travel;
}

function queueFor(doctorId) {
  // A booked follow-up joins the live queue on its day.
  db.appointments.forEach((a) => { if (a.status === 'scheduled' && dayKey(new Date(a.time)) === dayKey()) { a.status = 'waiting'; a.createdAt = Date.parse(a.time); } });
  return db.appointments.filter((a) => a.doctorId === doctorId && ['waiting', 'in_consultation'].includes(a.status) && dayKey(new Date(a.time)) <= dayKey())
    .sort((a, b) => a.createdAt - b.createdAt);
}
function waitMinutes(doctorId, ahead) { return ahead * MIN_PER_PATIENT + (db.delays[doctorId] || 0); }

// A follow-up is never due before its booked time.
const waitFor = (a, ahead) => Math.max(waitMinutes(a.doctorId, ahead), a.type === 'followup' ? Math.ceil((Date.parse(a.time) - Date.now()) / 60000) : 0);

function slots(doctorId, daysAhead) {
  const out = [];
  const date = dayKey(new Date(Date.now() + daysAhead * 86400000));
  for (const t of ['10:00', '11:30', '14:00', '16:30', '18:00']) {
    const iso = new Date(`${date}T${t}:00+05:30`).toISOString();
    if (!db.appointments.some((a) => a.doctorId === doctorId && a.time === iso && a.status !== 'cancelled')) out.push(iso);
  }
  return out;
}

function find_doctors(patient, { specialty }) {
  const q = String(specialty || '').toLowerCase();
  let list = doctors.filter((d) => d.specialty.toLowerCase().includes(q));
  if (!list.length) list = doctors.filter((d) => d.specialty === 'General Medicine');
  return list.map((d) => {
    const h = hospital(d.hospitalId);
    const ahead = queueFor(d.id).length;
    return { doctorId: d.id, name: d.name, specialty: d.specialty, hospital: h.name, patientsAhead: ahead, waitMinutes: waitMinutes(d.id, ahead), travelMinutes: travelMinutes(patient, h) };
  }).sort((a, b) => Math.max(a.waitMinutes, a.travelMinutes) - Math.max(b.waitMinutes, b.travelMinutes));
}

function propose(patient, type, title, detail, data) {
  // A newer proposal of the same type replaces the older pending one.
  db.proposals.forEach((p) => { if (p.patientId === patient.id && p.type === type && p.status === 'pending') p.status = 'replaced'; });
  db.proposals.push({ id: id('pr'), patientId: patient.id, type, title, detail, data, status: 'pending', createdAt: Date.now() });
  save();
  return { ok: true, note: 'Approval card shown to patient. Nothing is confirmed until they tap Approve.' };
}

function propose_booking(patient, { doctorId, reason }) {
  const d = doctor(doctorId);
  if (!d) return { error: 'Unknown doctorId. Call find_doctors first.' };
  if (queueFor(d.id).some((a) => a.patientId === patient.id)) return { error: 'You are already in this queue.' };
  const info = find_doctors(patient, { specialty: d.specialty }).find((x) => x.doctorId === d.id);
  return propose(patient, 'booking', `Book ${d.name} today`, `${d.specialty}, ${info.hospital}. About ${info.waitMinutes} min wait, ${info.travelMinutes} min travel.`, { doctorId: d.id, reason: String(reason || '').slice(0, 300) });
}

const latestRx = (patient) => [...db.prescriptions].reverse().find((r) => r.patientId === patient.id);

function check_pharmacy(patient) {
  const rx = latestRx(patient);
  if (!rx) return { error: 'No prescription on file.' };
  return rx.medicines.map((m) => ({
    medicine: m.name,
    availableAt: hospitals.filter((h) => (inventory[h.id][m.name.toLowerCase()] || 0) > 0).map((h) => ({ hospitalId: h.id, pharmacy: h.name }))
  }));
}

function propose_reservation(patient) {
  const rx = latestRx(patient);
  if (!rx) return { error: 'No prescription on file.' };
  // Only medicines on the doctor's prescription can ever be reserved.
  const own = doctor(rx.doctorId).hospitalId;
  const order = [own, ...hospitals.map((h) => h.id).filter((h) => h !== own)];
  const items = [], missing = [];
  for (const m of rx.medicines) {
    const h = order.find((x) => (inventory[x][m.name.toLowerCase()] || 0) > 0);
    if (h) items.push({ name: m.name, hospitalId: h }); else missing.push(m.name);
  }
  if (!items.length) return { error: 'None of the medicines are in stock.', missing };
  const detail = items.map((i) => `${i.name} at ${hospital(i.hospitalId).name}`).join('; ') + (missing.length ? `. Not in stock: ${missing.join(', ')}` : '') + '. A pharmacist checks the prescription at pickup.';
  return propose(patient, 'reservation', 'Reserve your medicines', detail, { items, rxId: rx.id });
}

function propose_followup(patient, { days }) {
  const rx = latestRx(patient);
  const n = Math.round(Number(days));
  if (!rx) return { error: 'No consultation on file.' };
  if (!(n >= 1 && n <= 180)) return { error: 'days must be between 1 and 180.' };
  let time, offset = n;
  while (!time && offset < n + 7) time = slots(rx.doctorId, offset++)[0];
  if (!time) return { error: 'No free slot found.' };
  return propose(patient, 'followup', `Follow-up with ${doctor(rx.doctorId).name}`, `${nice(time)} (doctor asked for a visit after ${n} day${n > 1 ? 's' : ''}).`, { doctorId: rx.doctorId, time });
}

function approve(patient, proposalId, yes) {
  const p = db.proposals.find((x) => x.id === proposalId && x.patientId === patient.id);
  if (!p || p.status !== 'pending') return { error: 'This request is no longer active.' };
  if (!yes) { p.status = 'declined'; save(); return { message: 'Okay, I will not do that.' }; }
  let message;
  if (p.type === 'booking' || p.type === 'followup') {
    const time = p.data.time || new Date().toISOString();
    if (p.data.time && db.appointments.some((a) => a.doctorId === p.data.doctorId && a.time === time && a.status !== 'cancelled')) { p.status = 'replaced'; save(); return { error: 'That slot was just taken. Ask me for another.' }; }
    db.appointments.push({ id: id('a'), patientId: patient.id, doctorId: p.data.doctorId, time, reason: p.data.reason || 'Follow-up', type: p.type, status: p.type === 'booking' ? 'waiting' : 'scheduled', createdAt: Date.now(), alerted: false });
    message = p.type === 'booking' ? `Booked with ${doctor(p.data.doctorId).name}. I am watching the queue and will tell you when to leave.` : `Follow-up booked for ${nice(time)}.`;
  } else {
    if (p.data.items.some((i) => (inventory[i.hospitalId][i.name.toLowerCase()] || 0) < 1)) { p.status = 'replaced'; save(); return { error: 'Stock changed. Ask me to check again.' }; }
    p.data.items.forEach((i) => { inventory[i.hospitalId][i.name.toLowerCase()]--; });
    db.reservations.push({ id: id('r'), patientId: patient.id, items: p.data.items, createdAt: Date.now() });
    message = 'Medicines reserved. Show your prescription at pickup.';
  }
  p.status = 'approved';
  save();
  return { message };
}

module.exports = { waitFor, find_doctors, propose_booking, check_pharmacy, propose_reservation, propose_followup, approve, queueFor, waitMinutes, travelMinutes, slots, hospital, doctor, latestRx, nice, dayKey };
