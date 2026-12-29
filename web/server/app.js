// The API: sign-in, accounts and roles, departments, faculty, courses, students, enrolment, marks and reports.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getDb } from './db.js';
import { exampleData } from './example.js';
import campus, { clashFor, missingPrerequisites, notifyStudent, checkCourseChange } from './campus.js';
import { MAX_CREDITS, MIN_AGE, PASS_MARKS, TERM, GRADES, gradeFor, gpa, standing, termOrder, attendanceRate } from '../public/js/rules.js';

const scryptAsync = promisify(scrypt);
const COOKIE = 'registrar_session';
const SESSION_SECONDS = 60 * 60 * 12;
export const ROLES = ['admin', 'registrar', 'instructor', 'student'];
const STAFF = ['admin', 'registrar'];
const ADMIN = ['admin'];

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };

// ---- passwords and tokens
async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verifyPassword(password, stored) {
  const [, salt, key] = (stored || '').split('$');
  if (!key) return false;
  const expected = Buffer.from(key, 'base64');
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length), expected);
}
const sha = t => createHash('sha256').update(String(t)).digest();
const tokenHash = t => sha(t).toString('hex');

// ---- input validation
const text = (value, label, max = 100) => {
  const s = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!s) fail(400, `${label} is required.`);
  if (s.length > max) fail(400, `${label} must be ${max} characters or fewer.`);
  return s;
};
const email = value => {
  const s = text(value, 'Email', 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail(400, 'Enter a valid email address.');
  return s;
};
const int = (value, label, min, max) => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} must be a whole number from ${min} to ${max}.`);
  return n;
};
const id = (value, label = 'Record') => int(value, label, 1, 2147483647);
export { fail, text, int, id, term, log, rateLimit, ownCourse, transcript, termsList, courseList, ROLES as ALL_ROLES };
const term = value => TERM.test(value) ? value : fail(400, 'A term looks like Fall-2026, Spring-2027 or Summer-2027.');
const password = value => {
  if (typeof value !== 'string' || value.length < 10) fail(400, 'Use a password with at least 10 characters.');
  if (value.length > 128) fail(400, 'Password is too long.');
  return value;
};
const marksValue = value => {
  if (value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) fail(400, 'Marks must be between 0 and 100.');
  return Math.round(n * 100) / 100;
};

async function rateLimit(db, key, limit, seconds) {
  const [row] = await db.query(
    `insert into registrar.rate_limits as r (key, count, reset_at) values ($1, 1, now() + make_interval(secs => $2))
     on conflict (key) do update set
       count = case when r.reset_at < now() then 1 else r.count + 1 end,
       reset_at = case when r.reset_at < now() then excluded.reset_at else r.reset_at end
     returning count`, [key, seconds]);
  if (row.count > limit) fail(429, 'Too many attempts. Wait a few minutes and try again.');
}

const log = (q, user, action) => q('insert into registrar.audit_log (actor, action) values ($1, $2)', [user.name, action]);
const publicUser = u => u && { id: u.id, name: u.name, email: u.email, role: u.role, studentId: u.student_id, facultyId: u.faculty_id };

async function startSession({ db, setCookie }, user) {
  const token = randomBytes(32).toString('base64url');
  await db.query('delete from registrar.sessions where expires_at < now()');
  await db.query('insert into registrar.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(secs => $3))',
    [tokenHash(token), user.id, SESSION_SECONDS]);
  setCookie(token, SESSION_SECONDS);
}

async function currentUser(db, token) {
  if (!token) return null;
  const [user] = await db.query(
    `select u.* from registrar.sessions s join registrar.users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now() and u.active`, [tokenHash(token)]);
  return user || null;
}

// ---- enrolment rules (the same checks, in the same order, as usp_EnrollStudent)
async function lockPair(q, studentId, courseId) {
  // Always student then course, so two requests cannot deadlock each other.
  const [student] = await q('select * from registrar.students where id = $1 for update', [studentId]);
  const [course] = await q('select * from registrar.courses where id = $1 for update', [courseId]);
  if (!course) fail(404, 'Unknown course.');
  if (!student) fail(404, 'Unknown student.');
  return { student, course };
}
const termCredits = async (q, studentId, t) => Number((await q(
  `select coalesce(sum(c.credits), 0) as total from registrar.enrollments e join registrar.courses c on c.id = e.course_id
   where e.student_id = $1 and e.term = $2`, [studentId, t]))[0].total);
const seatsTaken = async (q, courseId, t) => Number((await q(
  'select count(*) as n from registrar.enrollments where course_id = $1 and term = $2', [courseId, t]))[0].n);

export async function enroll(q, user, studentId, courseId, t, waitlist = false, override = false) {
  const { student, course } = await lockPair(q, studentId, courseId);
  const [dup] = await q('select 1 from registrar.enrollments where student_id = $1 and course_id = $2 and term = $3', [studentId, courseId, t]);
  if (dup) fail(409, `${student.full_name} is already enrolled in ${course.code} for ${t}.`);
  const missing = override ? [] : await missingPrerequisites(q, studentId, courseId, t);
  if (missing.length) fail(409, `${student.full_name} has not passed ${missing.join(' and ')}, required before ${course.code}.`);
  const clash = await clashFor(q, studentId, courseId, t);
  if (clash) fail(409, `${course.code} meets at the same time as ${clash}, which ${student.full_name} already takes in ${t}.`);
  if (await seatsTaken(q, courseId, t) >= course.capacity) {
    if (!waitlist) fail(409, `${course.code} is full for ${t}.`);
    const added = await q(
      'insert into registrar.waitlist (student_id, course_id, term) values ($1,$2,$3) on conflict do nothing returning id', [studentId, courseId, t]);
    if (!added.length) fail(409, `${student.full_name} is already on the waitlist for ${course.code}.`);
    await log(q, user, `Added ${student.full_name} to the ${course.code} waitlist for ${t}`);
    return { waitlisted: true };
  }
  const credits = await termCredits(q, studentId, t);
  if (credits + course.credits > MAX_CREDITS)
    fail(409, `Term limit of ${MAX_CREDITS} credit hours exceeded: ${student.full_name} has ${credits} in ${t} and ${course.code} adds ${course.credits}.`);
  await q('insert into registrar.enrollments (student_id, course_id, term) values ($1,$2,$3)', [studentId, courseId, t]);
  await q('delete from registrar.waitlist where student_id = $1 and course_id = $2 and term = $3', [studentId, courseId, t]);
  await log(q, user, `Enrolled ${student.full_name} in ${course.code} for ${t}${override ? ' (prerequisite waived)' : ''}`);
  await notifyStudent(q, studentId, `You are enrolled in ${course.code} ${course.name} for ${t}.`, '#/me');
  return { enrolled: true };
}

// Fill free seats from the waitlist, oldest first, skipping anyone who would pass the credit limit.
async function promote(q, user, courseId, t) {
  const [course] = await q('select * from registrar.courses where id = $1 for update', [courseId]);
  const waiting = await q(
    `select w.*, s.full_name from registrar.waitlist w join registrar.students s on s.id = w.student_id
     where w.course_id = $1 and w.term = $2 order by w.created_at, w.id`, [courseId, t]);
  const promoted = [];
  let free = course.capacity - await seatsTaken(q, courseId, t);
  for (const w of waiting) {
    if (free <= 0) break;
    if (await termCredits(q, w.student_id, t) + course.credits > MAX_CREDITS) continue;
    if ((await missingPrerequisites(q, w.student_id, courseId, t)).length || await clashFor(q, w.student_id, courseId, t)) continue;
    await notifyStudent(q, w.student_id, `A seat opened in ${course.code} for ${t} and you were moved off the waitlist.`, '#/me');
    await q('insert into registrar.enrollments (student_id, course_id, term) values ($1,$2,$3) on conflict do nothing', [w.student_id, courseId, t]);
    await q('delete from registrar.waitlist where id = $1', [w.id]);
    await log(q, user, `Moved ${w.full_name} from the waitlist into ${course.code} for ${t}`);
    promoted.push(w.full_name);
    free--;
  }
  return promoted;
}

// ---- reads
const RESULTS = `select e.id, e.student_id, s.full_name, e.course_id, c.code, c.name as course_name, c.credits,
    c.department_id, e.term, e.marks, e.enrolled_on
  from registrar.enrollments e
  join registrar.students s on s.id = e.student_id
  join registrar.courses c on c.id = e.course_id`;
const withGrade = r => ({ ...r, letter: gradeFor(r.marks)?.letter ?? null });

async function transcript(db, studentId) {
  const [student] = await db.query('select id, full_name, email, age from registrar.students where id = $1', [studentId]);
  if (!student) fail(404, 'Unknown student.');
  const rows = (await db.query(`${RESULTS} where e.student_id = $1 order by c.code`, [studentId])).map(withGrade);
  const terms = [...new Set(rows.map(r => r.term))].sort((a, b) => termOrder(a) - termOrder(b))
    .map(t => ({ term: t, courses: rows.filter(r => r.term === t), gpa: gpa(rows.filter(r => r.term === t))?.gpa ?? null }));
  const total = gpa(rows);
  const waiting = await db.query(
    `select w.id, w.term, c.code, c.name as course_name from registrar.waitlist w join registrar.courses c on c.id = w.course_id
     where w.student_id = $1 order by w.created_at`, [studentId]);
  const marked = await db.query(
    `select cs.course_id, cs.term, c.code, a.status from registrar.attendance a join registrar.class_sessions cs on cs.id = a.session_id
     join registrar.courses c on c.id = cs.course_id
     join registrar.enrollments e on e.student_id = a.student_id and e.course_id = cs.course_id and e.term = cs.term
     where a.student_id = $1 order by c.code, cs.held_on`, [studentId]);
  const attendance = [...marked.reduce((m, r) => m.set(`${r.term} ${r.code}`, [...(m.get(`${r.term} ${r.code}`) || []), r]), new Map()).values()]
    .map(list => ({ courseId: list[0].course_id, code: list[0].code, term: list[0].term, sessions: list.length,
      absent: list.filter(r => r.status === 'absent').length, rate: attendanceRate(list.map(r => r.status)) }));
  return { student, terms, waiting, attendance, gpa: total?.gpa ?? null, credits: total?.credits ?? 0, standing: standing(total?.gpa ?? null) };
}

async function termsList(db) {
  const rows = await db.query('select term from registrar.enrollments union select term from registrar.waitlist union select term from registrar.meetings');
  return rows.map(r => r.term).sort((a, b) => termOrder(b) - termOrder(a));
}

async function courseList(db, t, facultyId) {
  return db.query(
    `select c.id, c.code, c.name, c.credits, c.capacity, c.department_id, d.name as department, c.faculty_id, f.full_name as teacher,
       (select count(*) from registrar.enrollments e where e.course_id = c.id and e.term = $1)::int as enrolled,
       (select count(*) from registrar.waitlist w where w.course_id = c.id and w.term = $1)::int as waiting
     from registrar.courses c join registrar.departments d on d.id = c.department_id
     left join registrar.faculty f on f.id = c.faculty_id
     ${facultyId ? 'where c.faculty_id = $2' : ''} order by c.code`, facultyId ? [t, facultyId] : [t]);
}

async function reports(db, t) {
  const rows = (await db.query(`${RESULTS} order by s.full_name, c.code`)).map(withGrade);
  const inTerm = t ? rows.filter(r => r.term === t) : rows;
  const departments = await db.query('select id, name from registrar.departments order by name');
  const group = (list, key) => list.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) || []), r]), new Map());

  const courses = [...group(inTerm, 'code').values()].map(list => {
    const graded = list.filter(r => r.marks !== null);
    return {
      code: list[0].code, name: list[0].course_name, enrolled: list.length, graded: graded.length,
      average: graded.length ? Math.round(graded.reduce((a, r) => a + r.marks, 0) / graded.length * 100) / 100 : null,
      failed: graded.filter(r => r.marks < PASS_MARKS).length,
    };
  }).sort((a, b) => a.code.localeCompare(b.code));

  const toppers = departments.map(d => {
    const scores = [...group(inTerm.filter(r => r.department_id === d.id && r.marks !== null), 'student_id').values()]
      .map(list => ({ studentId: list[0].student_id, name: list[0].full_name, gpa: gpa(list).gpa }))
      .sort((a, b) => b.gpa - a.gpa || a.name.localeCompare(b.name));
    // Dense rank, so equal GPAs share a position, as in usp_DepartmentToppers.
    let position = 0, last;
    for (const s of scores) { if (s.gpa !== last) { position++; last = s.gpa; } s.position = position; }
    return { department: d.name, students: scores.filter(s => s.position <= 3) };
  }).filter(d => d.students.length);

  const distribution = GRADES.map(([, letter]) => ({ letter, count: inTerm.filter(r => r.letter === letter).length }));
  const standings = [...group(rows.filter(r => r.marks !== null), 'student_id').values()]
    .map(list => ({ studentId: list[0].student_id, name: list[0].full_name, ...gpa(list) }))
    .map(s => ({ ...s, standing: standing(s.gpa) })).sort((a, b) => b.gpa - a.gpa);
  return { courses, toppers, distribution, standings };
}

// ---- simple record types: departments, faculty, courses, students
const RECORDS = {
  rooms: {
    label: 'Room',
    list: 'select r.id, r.name, r.capacity, (select count(*) from registrar.meetings m where m.room_id = r.id)::int as meetings from registrar.rooms r order by r.name',
    fields: b => ({ name: text(b.name, 'Room name', 40), capacity: int(b.capacity, 'Room seats', 1, 2000) }),
    title: v => v.name,
  },
  departments: {
    label: 'Department',
    list: 'select d.id, d.name, (select count(*) from registrar.courses c where c.department_id = d.id)::int as courses, (select count(*) from registrar.faculty f where f.department_id = d.id)::int as faculty from registrar.departments d order by d.name',
    fields: b => ({ name: text(b.name, 'Department name') }),
    title: v => v.name,
  },
  faculty: {
    label: 'Faculty member',
    list: 'select f.id, f.full_name, f.email, f.department_id, d.name as department from registrar.faculty f join registrar.departments d on d.id = f.department_id order by f.full_name',
    fields: b => ({ full_name: text(b.full_name, 'Name', 80), email: email(b.email), department_id: id(b.department_id, 'Department') }),
    title: v => v.full_name,
  },
  courses: {
    label: 'Course',
    fields: b => {
      const code = text(b.code, 'Course code', 10).toUpperCase();
      if (!/^[A-Z0-9-]{2,10}$/.test(code)) fail(400, 'Course codes are 2 to 10 letters, numbers or dashes.');
      return {
        code, name: text(b.name, 'Course name'), credits: int(b.credits, 'Credit hours', 1, 6), capacity: int(b.capacity, 'Seats', 1, 1000),
        department_id: id(b.department_id, 'Department'), faculty_id: b.faculty_id ? id(b.faculty_id, 'Teacher') : null,
      };
    },
    title: v => v.code,
  },
  students: {
    label: 'Student',
    fields: b => ({ full_name: text(b.full_name, 'Name', 80), email: email(b.email), age: int(b.age, 'Age', MIN_AGE, 120) }),
    title: v => v.full_name,
  },
};

// Column and table names below come only from RECORDS, never from the request.
async function saveRecord(q, table, values, recordId) {
  const cols = Object.keys(values), params = Object.values(values);
  const sql = recordId
    ? `update registrar.${table} set ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} where id = $${cols.length + 1} returning id`
    : `insert into registrar.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`;
  const [row] = await q(sql, recordId ? [...params, recordId] : params);
  if (!row) fail(404, 'That record no longer exists.');
  return row.id;
}

// ---- routes: [method, pattern, roles (null = anyone), handler]
const routes = [];
const route = (method, pattern, roles, handler) => routes.push({
  method, roles, handler, re: new RegExp(`^${pattern.replace(/:\w+/g, '(\\d+)')}$`),
});

route('GET', 'status', null, async ({ db, user }) => {
  if (!db) return { available: false, user: null };
  const [row] = await db.query(`select exists(select 1 from registrar.users where role = 'admin') as has_admin`);
  return { available: true, user: publicUser(user), needsSetup: !row.has_admin, setupEnabled: (process.env.ADMIN_SETUP_TOKEN || '').length >= 16 };
});

route('POST', 'setup', null, async ctx => {
  const { db, body, ip } = ctx;
  await rateLimit(db, `setup:${ip}`, 8, 900);
  const expected = process.env.ADMIN_SETUP_TOKEN || '';
  if (expected.length < 16) fail(403, 'Setup is switched off. Set ADMIN_SETUP_TOKEN (16 characters or more) on the server.');
  if (!timingSafeEqual(sha(body.token ?? ''), sha(expected))) fail(403, 'That setup token is not correct.');
  const values = [text(body.name, 'Your name', 80), email(body.email), await hashPassword(password(body.password))];
  const user = await db.tx(async q => {
    await q('select pg_advisory_xact_lock(72700413)');
    const [existing] = await q(`select 1 from registrar.users where role = 'admin'`);
    if (existing) fail(409, 'An administrator already exists. Sign in instead.');
    const [row] = await q(`insert into registrar.users (name, email, password_hash, role) values ($1,$2,$3,'admin') returning *`, values);
    await log(q, row, 'Created the first administrator account');
    return row;
  });
  await startSession(ctx, user);
  return { user: publicUser(user) };
});

route('POST', 'login', null, async ctx => {
  const { db, body, ip } = ctx;
  const mail = email(body.email);
  await rateLimit(db, `login:${ip}`, 30, 900);
  await rateLimit(db, `login:${ip}:${mail}`, 8, 900);
  const [user] = await db.query('select * from registrar.users where email = $1 and active', [mail]);
  // Hash even for an unknown address so the response time does not reveal which accounts exist.
  const ok = await verifyPassword(String(body.password ?? '').slice(0, 128), user?.password_hash || 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
  if (!user || !ok) fail(401, 'Email or password is not correct.');
  await startSession(ctx, user);
  return { user: publicUser(user) };
});

route('POST', 'logout', null, async ({ db, token, setCookie }) => {
  if (token) await db.query('delete from registrar.sessions where token_hash = $1', [tokenHash(token)]);
  setCookie('', 0);
  return { ok: true };
});

route('POST', 'password', ROLES, async ({ db, user, body, token }) => {
  await rateLimit(db, `password:${user.id}`, 8, 900);
  if (!await verifyPassword(String(body.current ?? '').slice(0, 128), user.password_hash)) fail(403, 'Your current password is not correct.');
  await db.query('update registrar.users set password_hash = $1 where id = $2', [await hashPassword(password(body.next)), user.id]);
  await db.query('delete from registrar.sessions where user_id = $1 and token_hash <> $2', [user.id, tokenHash(token)]);
  return { ok: true };
});

route('GET', 'me', ['student'], ({ db, user }) => transcript(db, user.student_id));

route('GET', 'overview', ['admin', 'registrar', 'instructor'], async ({ db, user, query }) => {
  const terms = await termsList(db);
  const t = TERM.test(query.term) ? query.term : terms[0] || '';
  const courses = await courseList(db, t, user.role === 'instructor' ? user.faculty_id : null);
  if (user.role === 'instructor') return { term: t, terms, courses };
  const [counts] = await db.query(`select
    (select count(*) from registrar.students)::int as students, (select count(*) from registrar.courses)::int as courses,
    (select count(*) from registrar.faculty)::int as faculty, (select count(*) from registrar.departments)::int as departments,
    (select count(*) from registrar.enrollments)::int as enrollments,
    (select count(*) from registrar.enrollments where marks is null)::int as ungraded`);
  const recent = await db.query('select at, actor, action from registrar.audit_log order by id desc limit 8');
  return { term: t, terms, courses, counts, recent };
});

for (const [name, spec] of Object.entries(RECORDS)) {
  if (spec.list) route('GET', name, STAFF, async ({ db }) => ({ rows: await db.query(spec.list) }));
  const write = async ({ db, user, body, params }) => db.tx(async q => {
    const values = spec.fields(body);
    if (params[0] && name === 'courses') await checkCourseChange(q, params[0], values);
    if (params[0] && name === 'rooms') {
      const [big] = await q('select c.code, c.capacity from registrar.meetings m join registrar.courses c on c.id = m.course_id where m.room_id = $1 order by c.capacity desc limit 1', [params[0]]);
      if (big && big.capacity > values.capacity) fail(409, `${big.code} has ${big.capacity} seats and meets in this room.`);
    }
    const recordId = await saveRecord(q, name, values, params[0]);
    await log(q, user, `${params[0] ? 'Updated' : 'Added'} ${spec.label.toLowerCase()} ${spec.title(values)}`);
    // More seats may let people off the waitlist.
    if (name === 'courses' && params[0])
      for (const w of await q('select distinct term from registrar.waitlist where course_id = $1', [recordId])) await promote(q, user, recordId, w.term);
    return { id: recordId };
  });
  route('POST', name, STAFF, write);
  route('PUT', `${name}/:id`, STAFF, write);
  route('DELETE', `${name}/:id`, STAFF, ({ db, user, params }) => db.tx(async q => {
    if (name === 'faculty') {
      const [account] = await q('select email from registrar.users where faculty_id = $1 and active', [params[0]]);
      if (account) fail(409, `${account.email} signs in with this record. Switch that account off first.`);
    }
    // Which seats a student leaves behind must be read before the cascade removes them.
    const freed = name === 'students' ? await q('select course_id, term from registrar.enrollments where student_id = $1 and marks is null', [params[0]]) : [];
    const [row] = await q(`delete from registrar.${name} where id = $1 returning *`, [params[0]]);
    if (!row) fail(404, 'That record no longer exists.');
    await log(q, user, `Deleted ${spec.label.toLowerCase()} ${spec.title(row)}`);
    for (const seat of freed) await promote(q, user, seat.course_id, seat.term);
    return { ok: true };
  }));
}

route('GET', 'students', STAFF, async ({ db, query }) => {
  const q = `%${String(query.q || '').slice(0, 80).replace(/[\\%_]/g, '\\$&')}%`;
  const students = await db.query(
    'select id, full_name, email, age from registrar.students where full_name ilike $1 or email ilike $1 order by full_name limit 500', [q]);
  const results = await db.query(
    'select e.student_id, e.marks, c.credits from registrar.enrollments e join registrar.courses c on c.id = e.course_id');
  const by = new Map();
  for (const r of results) by.set(r.student_id, [...(by.get(r.student_id) || []), r]);
  return { rows: students.map(s => ({ ...s, courses: by.get(s.id)?.length || 0, gpa: gpa(by.get(s.id) || [])?.gpa ?? null })) };
});
route('GET', 'students/:id', STAFF, ({ db, params }) => transcript(db, params[0]));

route('POST', 'students/import', STAFF, async ({ db, user, body }) => {
  if (!Array.isArray(body.rows) || !body.rows.length) fail(400, 'There are no rows to import.');
  if (body.rows.length > 500) fail(400, 'Import up to 500 students at a time.');
  return db.tx(async q => {
    const skipped = [];
    let added = 0;
    for (const [i, raw] of body.rows.entries()) {
      let v;
      try { v = RECORDS.students.fields(raw || {}); } catch (e) { skipped.push(`Row ${i + 1}: ${e.message}`); continue; }
      const out = await q('insert into registrar.students (full_name, email, age) values ($1,$2,$3) on conflict (email) do nothing returning id',
        [v.full_name, v.email, v.age]);
      if (out.length) added++; else skipped.push(`Row ${i + 1}: ${v.email} is already on file.`);
    }
    await log(q, user, `Imported ${added} students`);
    return { added, skipped };
  });
});

route('GET', 'courses', ['admin', 'registrar', 'instructor'], async ({ db, user, query }) => {
  const terms = await termsList(db);
  const t = TERM.test(query.term) ? query.term : terms[0] || '';
  return { term: t, terms, rows: await courseList(db, t, user.role === 'instructor' ? user.faculty_id : null) };
});

async function ownCourse(q, user, courseId) {
  const [course] = await q('select * from registrar.courses where id = $1', [courseId]);
  if (!course) fail(404, 'Unknown course.');
  if (user.role === 'instructor' && course.faculty_id !== user.faculty_id) fail(403, 'You can only open courses you teach.');
  return course;
}

route('GET', 'courses/:id/roster', ['admin', 'registrar', 'instructor'], async ({ db, user, params, query }) => {
  const course = await ownCourse(db.query, user, params[0]);
  const t = term(query.term);
  const rows = (await db.query(`${RESULTS} where e.course_id = $1 and e.term = $2 order by s.full_name`, [course.id, t])).map(withGrade);
  const waiting = await db.query(
    `select w.id, w.student_id, s.full_name, w.created_at from registrar.waitlist w join registrar.students s on s.id = w.student_id
     where w.course_id = $1 and w.term = $2 order by w.created_at, w.id`, [course.id, t]);
  const meetings = await db.query('select m.*, r.name as room from registrar.meetings m join registrar.rooms r on r.id = m.room_id where m.course_id = $1 and m.term = $2 order by m.day, m.start_min', [course.id, t]);
  const prerequisites = await db.query('select c.id, c.code, c.name from registrar.prerequisites p join registrar.courses c on c.id = p.requires_id where p.course_id = $1 order by c.code', [course.id]);
  return { course, term: t, rows, waiting, meetings, prerequisites };
});

route('POST', 'enrollments', STAFF, ({ db, user, body }) =>
  db.tx(q => enroll(q, user, id(body.studentId, 'Student'), id(body.courseId, 'Course'), term(body.term), body.waitlist === true, body.override === true)));

route('PUT', 'enrollments/:id/marks', ['admin', 'registrar', 'instructor'], ({ db, user, body, params }) => db.tx(async q => {
  const marks = marksValue(body.marks);
  const [row] = await q(`${RESULTS} where e.id = $1`, [params[0]]);
  if (!row) fail(404, 'No matching enrolment.');
  await ownCourse(q, user, row.course_id);
  await q('update registrar.enrollments set marks = $1 where id = $2', [marks, row.id]);
  if (marks !== null) await notifyStudent(q, row.student_id, `Marks were recorded for ${row.code} ${row.course_name}, ${row.term}.`, '#/me');
  await log(q, user, marks === null ? `Cleared marks for ${row.full_name} in ${row.code}` : `Recorded ${marks} for ${row.full_name} in ${row.code}`);
  return { marks, letter: gradeFor(marks)?.letter ?? null };
}));

route('DELETE', 'enrollments/:id', STAFF, ({ db, user, params }) => db.tx(async q => {
  const [row] = await q(`${RESULTS} where e.id = $1`, [params[0]]);
  if (!row) fail(404, 'No matching enrolment.');
  await lockPair(q, row.student_id, row.course_id);
  if (row.marks !== null) fail(409, 'This enrolment has marks. Clear them before dropping the course.');
  await q('delete from registrar.enrollments where id = $1', [row.id]);
  await notifyStudent(q, row.student_id, `You were dropped from ${row.code} for ${row.term}.`, '#/me');
  await log(q, user, `Dropped ${row.full_name} from ${row.code} for ${row.term}`);
  return { ok: true, promoted: await promote(q, user, row.course_id, row.term) };
}));

route('DELETE', 'waitlist/:id', STAFF, ({ db, user, params }) => db.tx(async q => {
  const [row] = await q('delete from registrar.waitlist where id = $1 returning id', [params[0]]);
  if (!row) fail(404, 'That waitlist place no longer exists.');
  await log(q, user, 'Removed a waitlist place');
  return { ok: true };
}));

route('GET', 'reports', STAFF, async ({ db, query }) => {
  const terms = await termsList(db);
  const t = TERM.test(query.term) ? query.term : '';
  return { term: t, terms, ...await reports(db, t) };
});

route('GET', 'accounts', ADMIN, async ({ db }) => ({
  rows: await db.query('select id, name, email, role, active, student_id, faculty_id from registrar.users order by name'),
}));

async function accountLinks(q, role, body) {
  const studentId = role === 'student' ? id(body.student_id, 'Student record') : null;
  const facultyId = role === 'instructor' ? id(body.faculty_id, 'Faculty record') : null;
  return [studentId, facultyId];
}

route('POST', 'accounts', ADMIN, async ({ db, user, body }) => {
  const role = ROLES.includes(body.role) ? body.role : fail(400, 'Choose a role.');
  const values = [text(body.name, 'Name', 80), email(body.email), await hashPassword(password(body.password)), role];
  return db.tx(async q => {
    const [row] = await q(
      'insert into registrar.users (name, email, password_hash, role, student_id, faculty_id) values ($1,$2,$3,$4,$5,$6) returning id',
      [...values, ...await accountLinks(q, role, body)]);
    await log(q, user, `Created an account for ${values[0]} with the role ${role === 'instructor' ? 'teacher' : role}`);
    return { id: row.id };
  });
});

route('PUT', 'accounts/:id', ADMIN, async ({ db, user, body, params }) => {
  const hash = body.password ? await hashPassword(password(body.password)) : null;
  return db.tx(async q => {
    await q('select pg_advisory_xact_lock(72700413)');
    const [target] = await q('select * from registrar.users where id = $1', [params[0]]);
    if (!target) fail(404, 'That account no longer exists.');
    const role = body.role === undefined ? target.role : ROLES.includes(body.role) ? body.role : fail(400, 'Choose a role.');
    const active = body.active === undefined ? target.active : body.active === true;
    if (target.id === user.id && (role !== 'admin' || !active)) fail(409, 'You cannot remove your own administrator access.');
    const [studentId, facultyId] = role === target.role && body.student_id === undefined && body.faculty_id === undefined
      ? [target.student_id, target.faculty_id] : await accountLinks(q, role, body);
    await q('update registrar.users set role = $1, active = $2, student_id = $3, faculty_id = $4, password_hash = coalesce($5, password_hash) where id = $6',
      [role, active, studentId, facultyId, hash, target.id]);
    if (hash || !active || role !== target.role) await q('delete from registrar.sessions where user_id = $1 and $2', [target.id, target.id !== user.id]);
    await log(q, user, `Updated the account of ${target.name}`);
    return { ok: true };
  });
});

route('GET', 'audit', ADMIN, async ({ db }) => ({ rows: await db.query('select at, actor, action from registrar.audit_log order by id desc limit 200') }));

route('POST', 'example-data', ADMIN, ({ db, user }) => db.tx(async q => {
  await q('select pg_advisory_xact_lock(72700414)');
  const [row] = await q('select (select count(*) from registrar.departments) + (select count(*) from registrar.students) as n');
  if (Number(row.n)) fail(409, 'Example records can only be added to an empty register.');
  await exampleData(q, user, enroll);
  return { ok: true };
}));

campus({ route, promote, enroll });

// Postgres constraint failures become messages a person can act on.
function friendly(e) {
  if (e instanceof HttpError) return [e.status, e.message];
  if (e.code === '23505') return [409, 'A record with that name, code or email already exists.'];
  if (e.code === '23503') return [409, /delete/i.test(e.message) ? 'It is still in use by other records, so it cannot be deleted.' : 'A linked record does not exist.'];
  console.error(e);
  return [500, 'Something went wrong on the server.'];
}

export async function handle({ method, path, query = {}, body = {}, token, ip = 'local', secure = false }, db) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  const setCookie = (value, age) => {
    headers['set-cookie'] = `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  };
  const reply = (status, data) => ({ status, headers, body: data });
  try {
    let match;
    const found = routes.find(r => r.method === method && (match = r.re.exec(path)));
    if (!found) return reply(404, { error: 'Not found.' });
    if (!db && path !== 'status') return reply(503, { error: 'Accounts are unavailable right now.' });
    const user = db ? await currentUser(db, token) : null;
    if (found.roles) {
      if (!user) return reply(401, { error: 'Sign in to continue.' });
      if (!found.roles.includes(user.role)) return reply(403, { error: 'Your role does not allow that.' });
    }
    if (match.slice(1).some(v => Number(v) > 2147483647)) return reply(404, { error: 'That record no longer exists.' });
    const out = await found.handler({ db, user, body, query, token, ip, setCookie, params: match.slice(1).map(Number) });
    return reply(200, out);
  } catch (e) {
    const [status, error] = friendly(e);
    return reply(status, { error });
  }
}

export async function readRequest(req) {
  const url = new URL(req.url, 'http://local');
  const rewritten = url.searchParams.getAll('path');
  const path = (rewritten.length ? rewritten.join('/') : url.pathname.replace(/^\/api\/?/, '')).replace(/\/+$/, '');
  url.searchParams.delete('path');
  const method = req.method;
  let body = {};
  if (method !== 'GET' && method !== 'HEAD') {
    // A JSON content type cannot be sent cross-site without a preflight, which this API never approves.
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON.');
    if (req.body !== undefined) body = req.body;
    else {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 300000) throw new HttpError(413, 'Request is too large.');
      }
      body = raw ? JSON.parse(raw) : {};
    }
    if (typeof body !== 'object' || body === null) throw new HttpError(400, 'Send a JSON object.');
  }
  const token = (req.headers.cookie || '').split(';').map(c => c.trim().split('=')).find(c => c[0] === COOKIE)?.[1];
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  const secure = req.headers['x-forwarded-proto'] === 'https';
  return { method, path, query: Object.fromEntries(url.searchParams), body, token, ip, secure };
}

export function send(res, { status, headers, body }) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

export async function nodeHandler(req, res, database) {
  let request;
  try {
    request = await readRequest(req);
  } catch (e) {
    return send(res, { status: e.status || 400, headers: { 'content-type': 'application/json' }, body: { error: e.status ? e.message : 'The request could not be read.' } });
  }
  let db = database;
  try {
    if (db === undefined || typeof db === 'function') db = await getDb();
  } catch (e) {
    console.error(e);
    db = null;
  }
  send(res, await handle(request, db));
}
