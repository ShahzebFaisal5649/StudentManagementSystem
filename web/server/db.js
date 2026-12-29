// Postgres access. DATABASE_URL (or POSTGRES_URL) in production; an embedded PGlite for local work and tests.
// The database may be shared with other applications, so every table lives in the "registrar" schema and every
// statement names it: a pooled connection cannot rely on a session search_path.
const SCHEMA_VERSION = 2;

export const SCHEMA = [
  `create table if not exists registrar.meta (id int primary key, version int not null)`,
  `create table if not exists registrar.departments (
     id serial primary key, name text not null unique)`,
  `create table if not exists registrar.faculty (
     id serial primary key, full_name text not null, email text not null unique,
     department_id int not null references registrar.departments(id))`,
  `create table if not exists registrar.courses (
     id serial primary key, code text not null unique, name text not null,
     credits int not null check (credits between 1 and 6), capacity int not null check (capacity > 0),
     department_id int not null references registrar.departments(id),
     faculty_id int references registrar.faculty(id) on delete set null)`,
  `create table if not exists registrar.students (
     id serial primary key, full_name text not null, email text not null unique,
     age int not null check (age between 16 and 120), created_at timestamptz not null default now())`,
  `create table if not exists registrar.enrollments (
     id serial primary key,
     student_id int not null references registrar.students(id) on delete cascade,
     course_id int not null references registrar.courses(id),
     term text not null, enrolled_on date not null default current_date,
     marks numeric(5,2) check (marks between 0 and 100),
     unique (student_id, course_id, term))`,
  `create index if not exists enrollments_course on registrar.enrollments (course_id, term)`,
  `create table if not exists registrar.waitlist (
     id serial primary key,
     student_id int not null references registrar.students(id) on delete cascade,
     course_id int not null references registrar.courses(id) on delete cascade,
     term text not null, created_at timestamptz not null default now(),
     unique (student_id, course_id, term))`,
  `create table if not exists registrar.users (
     id serial primary key, name text not null, email text not null unique, password_hash text not null,
     role text not null check (role in ('admin','registrar','instructor','student')),
     student_id int references registrar.students(id) on delete cascade,
     faculty_id int references registrar.faculty(id) on delete cascade,
     active boolean not null default true, created_at timestamptz not null default now())`,
  `create table if not exists registrar.sessions (
     token_hash text primary key, user_id int not null references registrar.users(id) on delete cascade,
     expires_at timestamptz not null)`,
  `create table if not exists registrar.rate_limits (key text primary key, count int not null, reset_at timestamptz not null)`,
  `create table if not exists registrar.audit_log (
     id serial primary key, at timestamptz not null default now(), actor text not null, action text not null)`,
  `create table if not exists registrar.rooms (id serial primary key, name text not null unique, capacity int not null check (capacity > 0))`,
  `create table if not exists registrar.meetings (
     id serial primary key, course_id int not null references registrar.courses(id) on delete cascade,
     term text not null, day int not null check (day between 1 and 6), start_min int not null, end_min int not null check (end_min > start_min),
     room_id int not null references registrar.rooms(id))`,
  `create table if not exists registrar.prerequisites (
     course_id int not null references registrar.courses(id) on delete cascade,
     requires_id int not null references registrar.courses(id) on delete cascade,
     primary key (course_id, requires_id), check (course_id <> requires_id))`,
  `create table if not exists registrar.class_sessions (
     id serial primary key, course_id int not null references registrar.courses(id) on delete cascade,
     term text not null, held_on date not null, unique (course_id, term, held_on))`,
  `create table if not exists registrar.attendance (
     session_id int not null references registrar.class_sessions(id) on delete cascade,
     student_id int not null references registrar.students(id) on delete cascade,
     status text not null check (status in ('present','late','absent','excused')),
     primary key (session_id, student_id))`,
  `create table if not exists registrar.requests (
     id serial primary key, student_id int not null references registrar.students(id) on delete cascade,
     course_id int not null references registrar.courses(id) on delete cascade, term text not null,
     kind text not null check (kind in ('enrol','drop')),
     status text not null default 'pending' check (status in ('pending','approved','declined','withdrawn')),
     note text not null default '', reply text not null default '', created_at timestamptz not null default now(),
     decided_at timestamptz, decided_by text)`,
  `create unique index if not exists requests_one_pending on registrar.requests (student_id, course_id, term) where status = 'pending'`,
  `create table if not exists registrar.notifications (
     id serial primary key, user_id int not null references registrar.users(id) on delete cascade,
     message text not null, link text not null default '', created_at timestamptz not null default now(), read_at timestamptz)`,
  `create table if not exists registrar.transcripts (
     id serial primary key, code text not null unique, student_id int not null references registrar.students(id) on delete cascade,
     payload jsonb not null, issued_by text not null, issued_at timestamptz not null default now(), revoked_at timestamptz)`,
];

const parsers = { 20: Number, 1700: Number, 1082: v => v };

async function connectPg(url) {
  const pg = (await import('pg')).default;
  for (const [oid, fn] of Object.entries(parsers)) pg.types.setTypeParser(Number(oid), fn);
  const local = /@(localhost|127\.0\.0\.1)/.test(url);
  const pool = new pg.Pool({ connectionString: url, max: 3, ssl: local || /sslmode=/.test(url) ? undefined : { rejectUnauthorized: true } });
  const wrap = c => async (sql, params = []) => (await c.query(sql, params)).rows;
  return {
    query: wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn(wrap(client));
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback');
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function connectPglite(dir) {
  // The name is built at run time so the production bundle never includes PGlite.
  const name = ['@electric-sql', 'pglite'].join('/');
  const { PGlite } = await import(name);
  const db = new PGlite({ dataDir: dir, parsers });
  const wrap = c => async (sql, params = []) => (await c.query(sql, params)).rows;
  return { query: wrap(db), tx: fn => db.transaction(t => fn(wrap(t))), close: () => db.close() };
}

// Safe on every cold start: usually two queries, and an advisory lock stops two instances creating tables at once.
export async function migrate(db) {
  const [found] = await db.query(`select to_regclass('registrar.meta') is not null as ok`);
  if (found.ok) {
    const [row] = await db.query('select version from registrar.meta');
    if (row?.version >= SCHEMA_VERSION) return db;
  }
  await db.tx(async q => {
    await q('select pg_advisory_xact_lock(72700412)');
    await q('create schema if not exists registrar');
    for (const statement of SCHEMA) await q(statement);
    await q('insert into registrar.meta (id, version) values (1, $1) on conflict (id) do update set version = excluded.version', [SCHEMA_VERSION]);
  });
  return db;
}

let cached;
export function getDb() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) return Promise.resolve(null);
  cached ||= connectPg(url).then(migrate).catch(e => { cached = undefined; throw e; });
  return cached;
}
