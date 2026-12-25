require('dotenv').config();
const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = Number(process.env.PORT) || 3001;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.SUPABASE_KEY || '').trim();

const ROOMS_META = [
  { id: '14', name: 'ปราบ 14', type: 'LAB', capacity: 112 },
  { id: '24', name: 'ปราบ 24', type: 'LAB', capacity: 112 },
  { id: '34', name: 'ปราบ 34', type: 'LAB', capacity: 112 },
  { id: '44', name: 'ปราบ 44', type: 'LAB', capacity: 112 },
  { id: '54', name: 'ปราบ 54', type: 'SELF_ACCESS', capacity: 50 },
  { id: '64', name: 'ปราบ 64', type: 'SELF_ACCESS', capacity: 50 }
];

function hasValidGeminiKey() {
  const k = (process.env.GEMINI_API_KEY || '').trim();
  return k.length > 15 && !k.includes('ใส่คีย์');
}

function hasValidSupabase() {
  return SUPABASE_URL.startsWith('https://') && SUPABASE_KEY.length > 20 && !SUPABASE_KEY.includes('ใส่');
}

const supabase = hasValidSupabase() ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

async function logEvent(level, message) {
  if (!supabase) return;
  const time = new Date().toTimeString().slice(0, 8);
  await supabase.from('workflow_logs').insert({ time, level, message });
}

async function buildStatePayload() {
  if (!supabase) {
    const emptyRooms = {};
    ROOMS_META.forEach(r => { emptyRooms[r.id] = []; });
    return { rooms: emptyRooms, logs: [{ time: '--:--:--', level: 'WARNING', message: 'กรุณาใส่ SUPABASE_URL และ SUPABASE_KEY ในไฟล์ .env' }] };
  }

  const [
    { data: seatRows, error: seatErr },
    { data: bookingRows, error: bookingErr },
    { data: logs, error: logErr }
  ] = await Promise.all([
    supabase.from('seats').select('room_id, seat_code, zone, status, note').order('room_id').order('seat_code'),
    supabase.from('bookings').select('room_id, seat_code, student_id, student_name, course_name, mode, created_at').order('id', { ascending: false }),
    supabase.from('workflow_logs').select('time, level, message').order('id', { ascending: false }).limit(40)
  ]);

  if (seatErr || bookingErr || logErr) {
    const firstErr = (seatErr || bookingErr || logErr).message;
    const emptyRooms = {};
    ROOMS_META.forEach(r => { emptyRooms[r.id] = []; });
    return {
      rooms: emptyRooms,
      logs: [{ time: new Date().toTimeString().slice(0, 8), level: 'ERROR', message: 'Supabase Error: ' + firstErr }],
      debug: {
        seatErr: seatErr ? seatErr.message : null,
        bookingErr: bookingErr ? bookingErr.message : null,
        logErr: logErr ? logErr.message : null,
        urlPreview: SUPABASE_URL.slice(0, 40)
      }
    };
  }

  const bookingMap = {};
  for (const b of (bookingRows || [])) {
    const key = `${b.room_id}:${b.seat_code}`;
    if (!bookingMap[key]) bookingMap[key] = b;
  }

  const rooms = {};
  for (const r of ROOMS_META) rooms[r.id] = [];
  for (const s of (seatRows || [])) {
    const b = bookingMap[`${s.room_id}:${s.seat_code}`];
    if (!rooms[s.room_id]) rooms[s.room_id] = [];
    rooms[s.room_id].push({
      seat_code: s.seat_code,
      zone: s.zone,
      status: s.status,
      note: s.note || '',
      booking: s.status === 'BOOKED' && b ? {
        studentId: b.student_id,
        studentName: b.student_name,
        course: b.course_name,
        time: (b.created_at || '').slice(11, 16) || 'วันนี้'
      } : null
    });
  }

  return { rooms, logs: logs || [] };
}

function fallbackParseIntent(prompt) {
  const seatMatch = prompt.match(/\b(\d{1,3})\b/);
  const isBroken = /(เสีย|พัง|เปิดไม่ติด|ไม่ติด|ค้าง|ชำรุด)/.test(prompt);
  const countMatch = prompt.match(/(\d+)\s*ที่/);
  const count = countMatch ? Math.min(4, Math.max(1, parseInt(countMatch[1], 10))) : 1;
  const wantAc = /(แอร์|เย็น)/.test(prompt);
  const wantDoor = /(ประตู|ทางออก|ทางเข้า)/.test(prompt);
  let zone = 'ANY';
  if (/หน้าซ้าย/.test(prompt)) zone = 'FRONT_LEFT';
  else if (/หน้าขวา/.test(prompt)) zone = 'FRONT_RIGHT';
  else if (/หลังซ้าย/.test(prompt)) zone = 'BACK_LEFT';
  else if (/หลังขวา/.test(prompt)) zone = 'BACK_RIGHT';
  else if (/(หน้า|ใกล้อาจารย์|ข้างหน้า)/.test(prompt)) zone = 'FRONT_ALL';
  else if (/(หลัง|ห่างอาจารย์|ไกลอาจารย์|ด้านหลัง)/.test(prompt)) zone = 'BACK_ALL';
  else if (wantDoor) zone = 'DOOR';
  return { action: isBroken && seatMatch ? 'REPORT_BROKEN' : 'BOOK', seat_code: seatMatch ? parseInt(seatMatch[1], 10) : null, zone, count, want_ac: wantAc, want_door: wantDoor, note: prompt.slice(0, 80) };
}

async function callGeminiIntent(prompt, roomName, capacity) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const systemInstruction = `คุณคือตัวแยกคำสั่งสำหรับระบบจองห้องคอม ${roomName} (ความจุ ${capacity} ที่นั่ง) ตอบเป็น JSON เท่านั้น ไม่มี markdown:
{"action":"BOOK หรือ REPORT_BROKEN","seat_code":ตัวเลขหรือ null,"zone":"FRONT_LEFT|FRONT_RIGHT|BACK_LEFT|BACK_RIGHT|FRONT_ALL|BACK_ALL|DOOR|ANY","count":1-4,"want_ac":true/false,"want_door":true/false,"note":"สรุปสั้นๆ"}`;

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${systemInstruction}\nคำสั่งผู้ใช้: ${prompt}` }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
    })
  });
  if (!resp.ok) throw new Error(`Gemini API HTTP ${resp.status}`);
  const data = await resp.json();
  return JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
}

app.get('/api/status', (_req, res) => {
  res.json({
    geminiReady: hasValidGeminiKey(),
    supabaseReady: hasValidSupabase(),
    model: GEMINI_MODEL,
    database: 'Supabase Cloud',
    port: PORT
  });
});

app.get('/api/state', async (_req, res) => {
  try {
    res.json(await buildStatePayload());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/ai-workflow', async (req, res) => {
  if (!supabase) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า SUPABASE_URL / SUPABASE_KEY ใน .env' });
  const { roomId, prompt } = req.body || {};
  const meta = ROOMS_META.find(r => r.id === String(roomId)) || ROOMS_META[0];
  if (!prompt || !String(prompt).trim()) return res.status(400).json({ error: 'กรุณาพิมพ์คำสั่งก่อนครับ' });

  let intent;
  let usedGemini = false;
  if (hasValidGeminiKey()) {
    try {
      intent = await callGeminiIntent(String(prompt).trim(), meta.name, meta.capacity);
      usedGemini = true;
    } catch (err) {
      intent = fallbackParseIntent(String(prompt).trim());
      await logEvent('WARNING', `[${meta.name}] เรียก Gemini ไม่สำเร็จ ใช้ตัวช่วยสำรอง (${err.message})`);
    }
  } else {
    intent = fallbackParseIntent(String(prompt).trim());
  }

  if (intent.action === 'REPORT_BROKEN' && intent.seat_code) {
    const code = Number(intent.seat_code);
    if (code >= 1 && code <= meta.capacity) {
      await supabase.from('seats').update({ status: 'BROKEN', note: intent.note || String(prompt).slice(0, 60), updated_at: new Date().toISOString() }).eq('room_id', meta.id).eq('seat_code', code);
      await supabase.from('bookings').delete().eq('room_id', meta.id).eq('seat_code', code);
      await logEvent('WARNING', `[${meta.name}] ${usedGemini ? 'Gemini' : 'Parser'} แจ้งเครื่องเสีย #${code}: "${prompt}"`);
    } else {
      await logEvent('ERROR', `[${meta.name}] ไม่พบเลขที่นั่ง ${code} (มี 1–${meta.capacity})`);
    }
  } else {
    await logEvent('SUCCESS', `[${meta.name}] ${usedGemini ? 'Gemini' : 'Parser'} วิเคราะห์คำสั่ง: "${prompt}"`);
  }

  res.json({ usedGemini, model: GEMINI_MODEL, intent, state: await buildStatePayload() });
});

app.post('/api/bookings', async (req, res) => {
  if (!supabase) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า Supabase ใน .env' });
  const { roomId, seatCodes, studentId, studentName, course, mode } = req.body || {};
  const meta = ROOMS_META.find(r => r.id === String(roomId)) || ROOMS_META[0];
  if (!Array.isArray(seatCodes) || !seatCodes.length || !studentId || !studentName) {
    return res.status(400).json({ error: 'ข้อมูลไม่ครบถ้วน' });
  }
  const codes = seatCodes.map(Number);
  await supabase.from('seats').update({ status: 'BOOKED', note: '', updated_at: new Date().toISOString() }).eq('room_id', meta.id).in('seat_code', codes);
  await supabase.from('bookings').insert(codes.map(n => ({ room_id: meta.id, seat_code: n, student_id: studentId, student_name: studentName, course_name: course || '', mode: mode || 'CLASS' })));
  await logEvent('SUCCESS', `[${meta.name}] จองที่นั่ง ${codes.join(', ')} โดย ${studentId} ${studentName}`);
  res.json({ ok: true, state: await buildStatePayload() });
});

app.post('/api/seats/report-broken', async (req, res) => {
  if (!supabase) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า Supabase ใน .env' });
  const { roomId, seatCodes, note } = req.body || {};
  const meta = ROOMS_META.find(r => r.id === String(roomId)) || ROOMS_META[0];
  const codes = (seatCodes || []).map(Number);
  const { error: updErr } = await supabase.from('seats').update({ status: 'BROKEN', note: note || 'แจ้งเสียจากหน้าผังห้อง', updated_at: new Date().toISOString() }).eq('room_id', meta.id).in('seat_code', codes);
  if (updErr) return res.status(500).json({ error: 'บันทึกเครื่องเสียไม่สำเร็จ: ' + updErr.message });
  await supabase.from('bookings').delete().eq('room_id', meta.id).in('seat_code', codes);
  await logEvent('WARNING', `[${meta.name}] แจ้งเครื่องเสียที่นั่ง ${codes.join(', ')}`);
  res.json({ ok: true, state: await buildStatePayload() });
});

app.post('/api/seats/release', async (req, res) => {
  if (!supabase) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า Supabase ใน .env' });
  const { roomId, seatCode } = req.body || {};
  const meta = ROOMS_META.find(r => r.id === String(roomId)) || ROOMS_META[0];
  const n = Number(seatCode);
  await supabase.from('seats').update({ status: 'AVAILABLE', note: '', updated_at: new Date().toISOString() }).eq('room_id', meta.id).eq('seat_code', n);
  await supabase.from('bookings').delete().eq('room_id', meta.id).eq('seat_code', n);
  await logEvent('SUCCESS', `[${meta.name}] คืนสถานะว่างให้ที่นั่ง ${n}`);
  res.json({ ok: true, state: await buildStatePayload() });
});

app.post('/api/logs/clear', async (_req, res) => {
  if (!supabase) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า Supabase ใน .env' });
  await supabase.from('workflow_logs').delete().neq('id', 0);
  res.json({ ok: true, state: await buildStatePayload() });
});

app.post('/api/reset', async (_req, res) => {
  if (!supabase) return res.status(400).json({ error: 'ยังไม่ได้ตั้งค่า Supabase ใน .env' });
  await supabase.from('bookings').delete().neq('id', 0);
  await supabase.from('seats').update({ status: 'AVAILABLE', note: '' }).neq('seat_code', 0);
  await logEvent('SUCCESS', 'รีเซ็ตที่นั่งทั้งหมดกลับเป็น "ว่าง" เรียบร้อย');
  res.json({ ok: true, state: await buildStatePayload() });
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`NU SeatBox (Supabase) running at http://localhost:${PORT}`);
    console.log(`Gemini API: ${hasValidGeminiKey() ? 'READY (' + GEMINI_MODEL + ')' : 'NOT SET'}`);
    console.log(`Supabase Cloud: ${hasValidSupabase() ? 'READY' : 'NOT SET'}`);
  });
}

module.exports = app;