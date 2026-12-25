# NU SeatBox — วิธีรันกับ Supabase Cloud + Gemini API (`http://localhost:3001`)

1. เข้า **https://supabase.com** สร้าง Project ใหม่ (Free Plan)
2. ใน Supabase เปิดเมนู **SQL Editor → New query** ก๊อปเนื้อหาในไฟล์ **`supabase_schema.sql`** ไปวางแล้วกด **Run** (จะได้ครบ 4 ตาราง + 6 ห้อง + 548 ที่นั่งทันที)
3. ไปที่ **Project Settings → API** คัดลอกค่า **Project URL** และ **anon public key**
4. เปิดโฟลเดอร์นี้ใน **VS Code** หรือ **Antigravity** แล้วรันใน Terminal:
   ```bash
   npm install
   ```
5. คัดลอกไฟล์ `.env.example` แล้วเปลี่ยนชื่อเป็น **`.env`** จากนั้นใส่ค่าจริง:
   - `GEMINI_API_KEY` (จาก https://aistudio.google.com/apikey)
   - `SUPABASE_URL`
   - `SUPABASE_KEY`
6. สั่งรันเซิร์ฟเวอร์:
   ```bash
   npm start
   ```
7. เปิด Chrome ไปที่ **`http://localhost:3001`**
   - มุมซ้ายล่างจะขึ้น **`● Gemini API พร้อมใช้งาน`** (`gemini-2.5-flash • Supabase Cloud`)
   - ตอนอัดคลิปส่งอาจารย์ เปิดหน้า **Supabase → Table Editor** คู่กันได้เลย พอกดจองที่นั่งแล้วรีเฟรชตาราง `bookings` / `seats` ข้อมูลจะขึ้นจริงทันที!
