# CareSync: an agent that coordinates care between patient and doctor

Prototype for AI Agent Hackathon 2026 (Cosmicraft Labs). **All hospitals, doctors and data are fictional. Not for medical use.**

## Problem
After a patient books a visit, nobody coordinates the rest: when to leave, where to get medicines, when to return.

## Solution
A mobile web agent for the patient, plus a phone-friendly doctor portal. The doctor's actions trigger the agent without the patient asking.

- Understands symptoms in English or Hinglish and picks a specialty (no diagnosis)
- Proposes a booking; the patient approves
- Watches queue, delays and travel estimate and says when to leave
- On consultation end: checks mock pharmacy stock, offers reservation, proposes follow-up
- Shows an activity log of what it did

## How it works
`Doctor action → event → orchestrator agent → tools → approval card → patient taps → action`

| File | Role |
|---|---|
| `agent.js` | Single orchestrator (Gemini function calling), event handling, backup rules |
| `tools.js` | Scheduling, queue, pharmacy and follow-up tools; approvals |
| `server.js` | API, doctor PIN, queue alerts |
| `public/` | Mobile UI (installable to home screen, voice input where supported) |

## Demo script (two phones)
1. Phone A: join as patient, type the symptom, tap Approve. Four sample patients are ahead.
2. Phone B: doctor PIN, Dr. Asha Verma. Start and finish the first sample patient. Phone A says "Leave now".
3. Phone B: tap +15 min delay. Phone A updates.
4. Phone B: finish the other samples, then your patient with a medicine and "Come back after 5 days".
5. Phone A: approve the reservation and the follow-up.

## Safety
- Bookings and reservations run only after the patient approves
- Reservations are limited to medicines the doctor prescribed
- Emergency phrases are caught in code before the model, and point to 112 (a keyword list, so not exhaustive)
- If the model is unavailable, simple rules keep the flow working

## Run
    npm start          # http://localhost:3000, Node 18+
    npm test           # end-to-end flow in backup-rules mode

Copy `.env.example` to `.env` to add `GEMINI_API_KEY` (free from Google AI Studio) and set `DOCTOR_PIN`.

## Deploy (Render, free)
1. Push this folder to a public GitHub repo.
2. In Render choose **New > Blueprint** and pick the repo.
3. Enter `GEMINI_API_KEY` and `DOCTOR_PIN`.
4. Open the `onrender.com` link on both phones.

## Limits
Simulated pharmacy and travel times (no live traffic). State is lost when the free server restarts or sleeps. Demo-level login, no production security or medical-record compliance.

## Next
Persistent database, real hospital and pharmacy integrations, patient accounts and consent, push notifications, multiple hospitals.
