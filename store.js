// In-memory state with best-effort JSON persistence. All data is fictional.
const fs = require('fs');
const crypto = require('crypto');
const FILE = process.env.DATA_FILE || 'data.json';

const hospitals = [
  { id: 'h1', name: 'Sunrise Hospital (demo)', lat: 28.6139, lng: 77.2090, travel: 20 },
  { id: 'h2', name: 'Green Cross Clinic (demo)', lat: 28.5672, lng: 77.2100, travel: 35 },
  { id: 'h3', name: 'Lotus Care Centre (demo)', lat: 28.6448, lng: 77.2167, travel: 25 }
];
const doctors = [
  { id: 'd1', hospitalId: 'h1', name: 'Dr. Asha Verma', specialty: 'General Medicine' },
  { id: 'd2', hospitalId: 'h2', name: 'Dr. Rohan Iyer', specialty: 'General Medicine' },
  { id: 'd3', hospitalId: 'h1', name: 'Dr. Meera Shah', specialty: 'Dermatology' },
  { id: 'd4', hospitalId: 'h3', name: 'Dr. Kabir Khan', specialty: 'Orthopaedics' },
  { id: 'd5', hospitalId: 'h3', name: 'Dr. Neha Rao', specialty: 'ENT' }
];
const inventory = {
  'h1': { paracetamol: 40, cetirizine: 20, ors: 30, ibuprofen: 0, pantoprazole: 15 },
  'h2': { paracetamol: 10, ibuprofen: 25, amoxicillin: 12, ors: 5 },
  'h3': { paracetamol: 8, ibuprofen: 18, amoxicillin: 0, cetirizine: 9, pantoprazole: 4 }
};

const fresh = () => ({ patients: {}, appointments: [], prescriptions: [], reservations: [], proposals: [], events: [], delays: {} });
// Fictional walk-ins so the queue is not empty in the demo.
function seed(state) {
  ['Aman', 'Sana', 'Vikram', 'Priya'].forEach((n, i) => {
    const pid = 'demo' + i;
    state.patients[pid] = { id: pid, name: n + ' (sample)', bot: true, messages: [], activity: [], location: null };
    state.appointments.push({ id: 'seed' + i, patientId: pid, doctorId: 'd1', time: new Date().toISOString(), reason: 'Sample walk-in', type: 'booking', status: 'waiting', createdAt: Date.now() - 10000 + i, alerted: true });
  });
  return state;
}
let db = seed(fresh());
try { db = { ...fresh(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch {}

const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(db)); } catch {} };
const id = (p) => p + crypto.randomBytes(5).toString('hex');

const stock = JSON.stringify(inventory);
const reset = () => { Object.assign(db, seed(fresh())); Object.assign(inventory, JSON.parse(stock)); save(); };

module.exports = { reset, db, hospitals, doctors, inventory, save, id };
