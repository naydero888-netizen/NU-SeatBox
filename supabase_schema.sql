-- ก๊อปทั้งหมดนี้ไปวางใน Supabase -> SQL Editor -> New query -> กด Run

create table if not exists rooms (
  room_id text primary key,
  room_name text not null,
  room_type text not null,
  capacity integer not null
);

create table if not exists seats (
  room_id text not null references rooms(room_id) on delete cascade,
  seat_code integer not null,
  zone text not null,
  status text not null default 'AVAILABLE',
  note text default '',
  updated_at timestamptz default now(),
  primary key (room_id, seat_code)
);

create table if not exists bookings (
  id bigint generated always as identity primary key,
  room_id text not null,
  seat_code integer not null,
  student_id text not null,
  student_name text not null,
  course_name text not null,
  mode text not null default 'CLASS',
  created_at timestamptz default now(),
  foreign key (room_id, seat_code) references seats(room_id, seat_code) on delete cascade
);

create table if not exists workflow_logs (
  id bigint generated always as identity primary key,
  time text not null,
  level text not null,
  message text not null,
  created_at timestamptz default now()
);

-- ปิด RLS สำหรับโปรเจกต์ทดลอง/ส่งงานในห้องเรียน เพื่อให้ Node.js อ่าน-เขียนตารางได้ทันที
alter table rooms disable row level security;
alter table seats disable row level security;
alter table bookings disable row level security;
alter table workflow_logs disable row level security;

-- Seed 6 ห้องจริง (อาคารปราบไตรจักร ชั้น 4)
insert into rooms (room_id, room_name, room_type, capacity) values
  ('14', 'ปราบ 14', 'LAB', 112),
  ('24', 'ปราบ 24', 'LAB', 112),
  ('34', 'ปราบ 34', 'LAB', 112),
  ('44', 'ปราบ 44', 'LAB', 112),
  ('54', 'ปราบ 54', 'SELF_ACCESS', 50),
  ('64', 'ปราบ 64', 'SELF_ACCESS', 50)
on conflict (room_id) do nothing;

-- Seed ที่นั่งห้อง 112 เครื่อง (ปราบ 14, 24, 34, 44)
insert into seats (room_id, seat_code, zone, status, note)
select r, n,
  case when n between 1 and 28 then 'FRONT_LEFT'
       when n between 29 and 56 then 'FRONT_RIGHT'
       when n between 57 and 84 then 'BACK_LEFT'
       else 'BACK_RIGHT' end,
  'AVAILABLE',
  ''
from unnest(array['14','24','34','44']) as r
cross join generate_series(1, 112) as n
on conflict (room_id, seat_code) do nothing;

-- Seed ที่นั่งห้อง Self-Access 50 เครื่อง (ปราบ 54, 64)
insert into seats (room_id, seat_code, zone, status, note)
select r, n,
  case when n between 1 and 25 then 'LEFT' else 'RIGHT' end,
  'AVAILABLE',
  ''
from unnest(array['54','64']) as r
cross join generate_series(1, 50) as n
on conflict (room_id, seat_code) do nothing;

-- ข้อมูลตัวอย่างเล็กน้อย
update seats set status = 'BROKEN', note = 'คีย์บอร์ดปุ่ม Spacebar ค้าง' where room_id = '14' and seat_code = 21;
update seats set status = 'BROKEN', note = 'อินเทอร์เน็ตหลุด' where room_id = '14' and seat_code = 62;
update seats set status = 'BROKEN', note = 'หน้าจอเป็นเส้น' where room_id = '54' and seat_code = 48;

insert into workflow_logs (time, level, message) values
  ('09:05:00', 'SUCCESS', 'สร้างฐานข้อมูล Supabase ครบ 6 ห้อง (548 ที่นั่ง) พร้อมใช้งาน');
