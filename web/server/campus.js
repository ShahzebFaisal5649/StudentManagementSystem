// Timetable and rooms, prerequisites, attendance, student requests, notifications and verifiable transcripts.
import { randomBytes } from 'node:crypto';
import { fail, text, int, id, term, log, rateLimit, ownCourse, transcript, termsList, courseList, ALL_ROLES } from './app.js';
import { ATTENDANCE, DAYS, MAX_CREDITS, PASS_MARKS, TERM, attendanceRate, clock, currentTerm, overlaps, termOrder } from '../public/js/rules.js';

const STAFF = ['admin', 'registrar'];
const TEACHING = ['admin', 'registrar', 'instructor'];

const MEETINGS = `select m.id, m.course_id, m.term, m.day, m.start_min, m.end_min, m.room_id, r.name as room,
    c.code, c.name as course_name, c.faculty_id, f.full_name as teacher
  from registrar.meetings m
  join registrar.rooms r on r.id = m.room_id
  join registrar.courses c on c.id = m.course_id
  left join registrar.faculty f on f.id = c.faculty_id`;

// ---- rules used by enrolment
export async function missingPrerequisites(q, studentId, courseId, t) {
  const needed = await q('select c.id, c.code from registrar.prerequisites p join registrar.courses c on c.id = p.requires_id where p.course_id = $1 order by c.code', [courseId]);
  if (!needed.length) return [];
  const passed = await q('select course_id, term from registrar.enrollments where student_id = $1 and marks >= $2', [studentId, PASS_MARKS]);
  return needed.filter(n => !passed.some(p => p.course_id === n.id && termOrder(p.term) < termOrder(t))).map(n => n.code);
}

// The code of a course the student already takes that term whose meetings overlap this one, or null.
export async function clashFor(q, studentId, courseId, t) {
  const wanted = await q(`${MEETINGS} where m.course_id = $1 and m.term = $2`, [courseId, t]);
  if (!wanted.length) return null;
  const taken = await q(`${MEETINGS} join registrar.enrollments e on e.course_id = m.course_id and e.term = m.term
    where e.student_id = $1 and m.term = $2 and m.course_id <> $3`, [studentId, t, courseId]);
  return taken.find(b => wanted.some(a => overlaps(a, b)))?.code ?? null;
}

export async function checkCourseChange(q, courseId, values) {
  const [old] = await q('select * from registrar.courses where id = $1 for update', [courseId]);
  if (!old) return;
  if (values.capacity < old.capacity) {
    const [most] = await q('select term, count(*)::int as n from registrar.enrollments where course_id = $1 group by term order by n desc limit 1', [courseId]);
    if (most && most.n > values.capacity) fail(409, `${most.n} students are enrolled for ${most.term}, so the course cannot have fewer seats than that.`);
  }
  if (values.capacity > old.capacity) {
    const [room] = await q('select r.name, r.capacity from registrar.meetings m join registrar.rooms r on r.id = m.room_id where m.course_id = $1 order by r.capacity limit 1', [courseId]);
    if (room && values.capacity > room.capacity) fail(409, `${room.name}, where this course meets, only holds ${room.capacity}.`);
  }
  if (values.credits > old.credits) {
    const [over] = await q(`select s.full_name, e.term from registrar.enrollments e join registrar.students s on s.id = e.student_id
      where e.course_id = $1 and (select sum(c.credits) from registrar.enrollments x join registrar.courses c on c.id = x.course_id
        where x.student_id = e.student_id and x.term = e.term) + $2 > $3 limit 1`, [courseId, values.credits - old.credits, MAX_CREDITS]);
    if (over) fail(409, `${over.full_name} would pass ${MAX_CREDITS} credit hours in ${over.term}.`);
  }
  if (values.faculty_id && values.faculty_id !== old.faculty_id) {
    const mine = await q(`${MEETINGS} where m.course_id = $1`, [courseId]);
    const theirs = await q(`${MEETINGS} where c.faculty_id = $1 and c.id <> $2`, [values.faculty_id, courseId]);
    const clash = theirs.find(b => mine.some(a => a.term === b.term && overlaps(a, b)));
    if (clash) fail(409, `That teacher already teaches ${clash.code} at one of these times in ${clash.term}.`);
  }
}

// ---- notifications
export const notifyStudent = (q, studentId, message, link) => q(
  'insert into registrar.notifications (user_id, message, link) select id, $2, $3 from registrar.users where student_id = $1 and active', [studentId, message, link]);
const notifyStaff = (q, message, link) => q(
  `insert into registrar.notifications (user_id, message, link) select id, $1, $2 from registrar.users where role in ('admin','registrar') and active`, [message, link]);

const minutes = (value, label) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? ''));
  if (!m) fail(400, `${label} must be a time such as 09:30.`);
  return Number(m[1]) * 60 + Number(m[2]);
};
const day = value => {
  const s = String(value ?? '');
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) fail(400, 'Enter a real date.');
  if (d.getTime() > Date.now() + 14 * 3600 * 1000) fail(400, 'Attendance cannot be taken for a day that has not happened yet.');
  if (d.getUTCFullYear() < 2000) fail(400, 'Enter a real date.');
  return s;
};

// Ten characters from a 32 letter alphabet without look-alikes: 50 bits, shown as XXXXX-XXXXX.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => [...randomBytes(10)].map(b => ALPHABET[b % 32]).join('').replace(/^(.{5})/, '$1-');

export default function campus({ route, promote, enroll }) {
  // ---- timetable
  route('GET', 'timetable', ALL_ROLES, async ({ db, user, query }) => {
    const terms = await termsList(db);
    const t = TERM.test(query.term) ? query.term : terms.includes(currentTerm()) ? currentTerm() : terms[0] || currentTerm();
    let rows = await db.query(`${MEETINGS} where m.term = $1 order by m.day, m.start_min, c.code`, [t]);
    if (user.role === 'instructor') rows = rows.filter(r => r.faculty_id === user.faculty_id);
    if (user.role === 'student') {
      const mine = new Set((await db.query('select course_id from registrar.enrollments where student_id = $1 and term = $2', [user.student_id, t])).map(r => r.course_id));
      rows = rows.filter(r => mine.has(r.course_id));
    }
    return { term: t, terms: [...new Set([t, ...terms])].sort((a, b) => termOrder(b) - termOrder(a)), rows };
  });

  route('POST', 'meetings', STAFF, ({ db, user, body }) => db.tx(async q => {
    await q('select pg_advisory_xact_lock(72700415)');
    const t = term(body.term);
    const slot = { day: int(body.day, 'Day', 1, 6), start_min: minutes(body.start, 'Start'), end_min: minutes(body.end, 'End') };
    if (slot.end_min - slot.start_min < 30 || slot.end_min - slot.start_min > 240) fail(400, 'A class lasts from 30 minutes to 4 hours.');
    const [course] = await q('select * from registrar.courses where id = $1', [id(body.courseId, 'Course')]);
    if (!course) fail(404, 'Unknown course.');
    const [room] = await q('select * from registrar.rooms where id = $1', [id(body.roomId, 'Room')]);
    if (!room) fail(404, 'Unknown room.');
    if (course.capacity > room.capacity) fail(409, `${room.name} holds ${room.capacity}, fewer than the ${course.capacity} seats of ${course.code}.`);
    const others = (await q(`${MEETINGS} where m.term = $1 and m.day = $2`, [t, slot.day])).filter(m => overlaps(m, slot));
    const busy = others.find(m => m.room_id === room.id);
    if (busy) fail(409, `${room.name} is taken by ${busy.code} from ${clock(busy.start_min)} to ${clock(busy.end_min)}.`);
    if (others.some(m => m.course_id === course.id)) fail(409, `${course.code} already meets then.`);
    const taught = course.faculty_id && others.find(m => m.faculty_id === course.faculty_id);
    if (taught) fail(409, `${taught.teacher} is teaching ${taught.code} at that time.`);
    const students = await q('select student_id from registrar.enrollments where course_id = $1 and term = $2', [course.id, t]);
    if (students.length && others.length) {
      const taking = await q('select student_id, course_id from registrar.enrollments where term = $1', [t]);
      const ids = new Set(others.map(m => m.course_id));
      const here = new Set(students.map(s => s.student_id));
      const stuck = new Set(taking.filter(r => ids.has(r.course_id) && here.has(r.student_id)).map(r => r.student_id));
      if (stuck.size) fail(409, `${stuck.size} enrolled student${stuck.size > 1 ? 's already have' : ' already has'} a class at that time.`);
    }
    const [row] = await q('insert into registrar.meetings (course_id, term, day, start_min, end_min, room_id) values ($1,$2,$3,$4,$5,$6) returning id',
      [course.id, t, slot.day, slot.start_min, slot.end_min, room.id]);
    await log(q, user, `Scheduled ${course.code} on ${DAYS[slot.day - 1]} at ${clock(slot.start_min)} in ${room.name} for ${t}`);
    return { id: row.id };
  }));

  route('DELETE', 'meetings/:id', STAFF, ({ db, user, params }) => db.tx(async q => {
    const [row] = await q('delete from registrar.meetings where id = $1 returning course_id, term', [params[0]]);
    if (!row) fail(404, 'That class time no longer exists.');
    const [course] = await q('select code from registrar.courses where id = $1', [row.course_id]);
    await log(q, user, `Removed a class time of ${course.code} for ${row.term}`);
    await promote(q, user, row.course_id, row.term);
    return { ok: true };
  }));

  // ---- prerequisites
  route('POST', 'courses/:id/prerequisites', STAFF, ({ db, user, body, params }) => db.tx(async q => {
    await q('select pg_advisory_xact_lock(72700416)');
    const requires = id(body.requiresId, 'Course');
    const courses = await q('select id, code from registrar.courses where id = $1 or id = $2', [params[0], requires]);
    const course = courses.find(c => c.id === params[0]), needed = courses.find(c => c.id === requires);
    if (!course || !needed) fail(404, 'Unknown course.');
    if (course.id === needed.id) fail(409, 'A course cannot require itself.');
    const links = await q('select * from registrar.prerequisites');
    const reaches = (from, to, seen = new Set()) => from === to
      || links.some(l => l.course_id === from && !seen.has(l.requires_id) && (seen.add(l.requires_id), reaches(l.requires_id, to, seen)));
    if (reaches(needed.id, course.id)) fail(409, `${needed.code} already depends on ${course.code}, so this would form a loop.`);
    await q('insert into registrar.prerequisites (course_id, requires_id) values ($1,$2) on conflict do nothing', [course.id, needed.id]);
    await log(q, user, `Made ${needed.code} a prerequisite of ${course.code}`);
    return { ok: true };
  }));

  route('DELETE', 'courses/:id/prerequisites/:requires', STAFF, ({ db, user, params }) => db.tx(async q => {
    const gone = await q('delete from registrar.prerequisites where course_id = $1 and requires_id = $2 returning course_id', [params[0], params[1]]);
    if (!gone.length) fail(404, 'That prerequisite no longer exists.');
    await log(q, user, 'Removed a prerequisite');
    return { ok: true };
  }));

  // ---- attendance
  route('GET', 'courses/:id/attendance', TEACHING, async ({ db, user, params, query }) => {
    const course = await ownCourse(db.query, user, params[0]);
    const t = term(query.term);
    const sessions = await db.query('select id, held_on from registrar.class_sessions where course_id = $1 and term = $2 order by held_on desc', [course.id, t]);
    const marks = await db.query(`select a.session_id, a.student_id, a.status from registrar.attendance a
      join registrar.class_sessions cs on cs.id = a.session_id where cs.course_id = $1 and cs.term = $2`, [course.id, t]);
    const students = await db.query(`select s.id, s.full_name from registrar.enrollments e join registrar.students s on s.id = e.student_id
      where e.course_id = $1 and e.term = $2 order by s.full_name`, [course.id, t]);
    return {
      term: t,
      sessions: sessions.map(s => ({ ...s, marks: Object.fromEntries(marks.filter(m => m.session_id === s.id).map(m => [m.student_id, m.status])) })),
      students: students.map(s => {
        const list = marks.filter(m => m.student_id === s.id).map(m => m.status);
        return { ...s, sessions: list.length, absent: list.filter(x => x === 'absent').length, rate: attendanceRate(list) };
      }),
    };
  });

  route('POST', 'courses/:id/attendance', TEACHING, ({ db, user, params, body }) => db.tx(async q => {
    const course = await ownCourse(q, user, params[0]);
    const t = term(body.term), date = day(body.date);
    const enrolled = new Set((await q('select student_id from registrar.enrollments where course_id = $1 and term = $2', [course.id, t])).map(r => r.student_id));
    const entries = Object.entries(body.marks && typeof body.marks === 'object' ? body.marks : {}).map(([k, v]) => [Number(k), v]);
    if (!entries.length) fail(400, 'Mark at least one student.');
    if (entries.some(([s, v]) => !enrolled.has(s) || !ATTENDANCE.includes(v))) fail(400, 'Attendance can only be recorded for students enrolled in this course.');
    const [session] = await q(`insert into registrar.class_sessions (course_id, term, held_on) values ($1,$2,$3)
      on conflict (course_id, term, held_on) do update set held_on = excluded.held_on returning id`, [course.id, t, date]);
    for (const [student, status] of entries)
      await q('insert into registrar.attendance (session_id, student_id, status) values ($1,$2,$3) on conflict (session_id, student_id) do update set status = excluded.status',
        [session.id, student, status]);
    await log(q, user, `Took attendance for ${course.code} on ${date}`);
    return { id: session.id };
  }));

  route('DELETE', 'attendance/:id', TEACHING, ({ db, user, params }) => db.tx(async q => {
    const [session] = await q('select * from registrar.class_sessions where id = $1', [params[0]]);
    if (!session) fail(404, 'That class session no longer exists.');
    const course = await ownCourse(q, user, session.course_id);
    await q('delete from registrar.class_sessions where id = $1', [session.id]);
    await log(q, user, `Deleted the ${course.code} attendance for ${session.held_on}`);
    return { ok: true };
  }));

  // ---- student self service
  route('GET', 'catalogue', ['student'], async ({ db, user, query }) => {
    const now = currentTerm();
    const year = Number(now.slice(-4));
    const terms = [year, year + 1].flatMap(y => [`Spring-${y}`, `Summer-${y}`, `Fall-${y}`]).filter(x => termOrder(x) >= termOrder(now));
    const t = terms.includes(query.term) ? query.term : now;
    const courses = await courseList(db, t, null);
    const mine = await db.query('select id, course_id, term, marks from registrar.enrollments where student_id = $1', [user.student_id]);
    const waiting = await db.query('select course_id from registrar.waitlist where student_id = $1 and term = $2', [user.student_id, t]);
    const pending = await db.query(`select course_id, kind from registrar.requests where student_id = $1 and term = $2 and status = 'pending'`, [user.student_id, t]);
    const meetings = await db.query(`${MEETINGS} where m.term = $1 order by m.day, m.start_min`, [t]);
    const passed = new Set((await db.query('select course_id from registrar.enrollments where student_id = $1 and marks >= $2', [user.student_id, PASS_MARKS])).map(r => r.course_id));
    const needs = await db.query('select p.course_id, c.code from registrar.prerequisites p join registrar.courses c on c.id = p.requires_id order by c.code');
    const rows = [];
    for (const c of courses) {
      const enrolment = mine.find(e => e.course_id === c.id && e.term === t);
      rows.push({
        id: c.id, code: c.code, name: c.name, credits: c.credits, capacity: c.capacity, enrolled: c.enrolled, department: c.department, teacher: c.teacher,
        meetings: meetings.filter(m => m.course_id === c.id).map(m => ({ day: m.day, start_min: m.start_min, end_min: m.end_min, room: m.room })),
        requires: needs.filter(n => n.course_id === c.id).map(n => n.code),
        missing: await missingPrerequisites(db.query, user.student_id, c.id, t),
        clash: enrolment ? null : await clashFor(db.query, user.student_id, c.id, t),
        state: enrolment ? 'enrolled' : waiting.some(w => w.course_id === c.id) ? 'waiting' : '',
        marked: enrolment ? enrolment.marks !== null : false,
        passed: passed.has(c.id),
        pending: pending.find(p => p.course_id === c.id)?.kind ?? null,
      });
    }
    const credits = rows.filter(r => r.state === 'enrolled').reduce((n, r) => n + r.credits, 0);
    return { term: t, terms, rows, credits };
  });

  const REQUESTS = `select r.*, c.code, c.name as course_name, c.credits, s.full_name from registrar.requests r
    join registrar.courses c on c.id = r.course_id join registrar.students s on s.id = r.student_id`;

  route('GET', 'requests', ['admin', 'registrar', 'student'], async ({ db, user }) => ({
    rows: user.role === 'student'
      ? await db.query(`${REQUESTS} where r.student_id = $1 order by r.id desc limit 100`, [user.student_id])
      : await db.query(`${REQUESTS} order by (r.status <> 'pending'), r.id desc limit 200`),
  }));

  route('POST', 'requests', ['student'], ({ db, user, body }) => db.tx(async q => {
    await rateLimit({ query: q }, `requests:${user.id}`, 40, 900);
    const t = term(body.term);
    if (termOrder(t) < termOrder(currentTerm()) || Number(t.slice(-4)) > Number(currentTerm().slice(-4)) + 1) fail(400, 'Requests are for this term or a coming one.');
    const kind = body.kind === 'drop' ? 'drop' : body.kind === 'enrol' ? 'enrol' : fail(400, 'Choose enrol or drop.');
    const [course] = await q('select * from registrar.courses where id = $1', [id(body.courseId, 'Course')]);
    if (!course) fail(404, 'Unknown course.');
    const [enrolment] = await q('select marks from registrar.enrollments where student_id = $1 and course_id = $2 and term = $3', [user.student_id, course.id, t]);
    if (kind === 'enrol' && enrolment) fail(409, `You are already enrolled in ${course.code} for ${t}.`);
    if (kind === 'drop' && !enrolment) fail(409, `You are not enrolled in ${course.code} for ${t}.`);
    if (kind === 'drop' && enrolment.marks !== null) fail(409, 'This course already has marks and cannot be dropped.');
    if (kind === 'enrol') {
      const [done] = await q('select term from registrar.enrollments where student_id = $1 and course_id = $2 and marks >= $3 limit 1', [user.student_id, course.id, PASS_MARKS]);
      if (done) fail(409, `You already passed ${course.code} in ${done.term}. Ask the registrar if you need to retake it.`);
      const missing = await missingPrerequisites(q, user.student_id, course.id, t);
      if (missing.length) fail(409, `You need to pass ${missing.join(' and ')} before ${course.code}.`);
      const clash = await clashFor(q, user.student_id, course.id, t);
      if (clash) fail(409, `${course.code} meets at the same time as ${clash}.`);
    }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const [row] = await q(`insert into registrar.requests (student_id, course_id, term, kind, note) values ($1,$2,$3,$4,$5)
      on conflict do nothing returning id`, [user.student_id, course.id, t, kind, note]);
    if (!row) fail(409, `You already have a request waiting for ${course.code}.`);
    await notifyStaff(q, `${user.name} asks to ${kind} ${course.code} for ${t}.`, '#/requests');
    return { id: row.id };
  }));

  route('DELETE', 'requests/:id', ['student'], ({ db, user, params }) => db.tx(async q => {
    const [row] = await q(`update registrar.requests set status = 'withdrawn', decided_at = now() where id = $1 and student_id = $2 and status = 'pending' returning id`,
      [params[0], user.student_id]);
    if (!row) fail(404, 'No waiting request of yours has that number.');
    return { ok: true };
  }));

  // Approval runs the same rules as enrolling by hand. If they refuse, the request stays waiting.
  route('POST', 'requests/:id/decide', STAFF, ({ db, user, body, params }) => db.tx(async q => {
    const [row] = await q(`${REQUESTS} where r.id = $1 for update of r`, [params[0]]);
    if (!row) fail(404, 'That request no longer exists.');
    if (row.status !== 'pending') fail(409, 'That request has already been answered.');
    const approve = body.approve === true;
    const reply = typeof body.reply === 'string' ? body.reply.trim().slice(0, 300) : '';
    if (!approve && !reply) fail(400, 'Give a reason when you decline.');
    let outcome = {};
    if (approve && row.kind === 'enrol') outcome = await enroll(q, user, row.student_id, row.course_id, row.term, body.waitlist === true, body.override === true);
    if (approve && row.kind === 'drop') {
      const [enrolment] = await q('select id, marks from registrar.enrollments where student_id = $1 and course_id = $2 and term = $3', [row.student_id, row.course_id, row.term]);
      if (!enrolment) fail(409, 'The student is no longer enrolled. Decline the request.');
      if (enrolment.marks !== null) fail(409, 'This enrolment has marks. Decline the request or clear the marks first.');
      await q('delete from registrar.enrollments where id = $1', [enrolment.id]);
      await log(q, user, `Dropped ${row.full_name} from ${row.code} for ${row.term}`);
      outcome = { promoted: await promote(q, user, row.course_id, row.term) };
    }
    await q('update registrar.requests set status = $1, reply = $2, decided_at = now(), decided_by = $3 where id = $4',
      [approve ? 'approved' : 'declined', reply, user.name, row.id]);
    await notifyStudent(q, row.student_id, `Your request to ${row.kind} ${row.code} for ${row.term} was ${approve ? outcome.waitlisted ? 'approved: the course is full, so you are on the waitlist' : 'approved' : 'declined'}.${reply ? ` ${reply}` : ''}`, '#/requests');
    await log(q, user, `${approve ? 'Approved' : 'Declined'} the ${row.kind === 'drop' ? 'drop' : 'enrolment'} request from ${row.full_name} for ${row.code}`);
    return { ok: true, ...outcome };
  }));

  // ---- notifications
  route('GET', 'notifications', ALL_ROLES, async ({ db, user }) => {
    const rows = await db.query('select id, message, link, created_at, read_at from registrar.notifications where user_id = $1 order by id desc limit 50', [user.id]);
    const [count] = await db.query('select count(*)::int as n from registrar.notifications where user_id = $1 and read_at is null', [user.id]);
    return { rows, unread: count.n };
  });
  route('POST', 'notifications/read', ALL_ROLES, async ({ db, user }) => {
    await db.query('update registrar.notifications set read_at = now() where user_id = $1 and read_at is null', [user.id]);
    return { ok: true };
  });

  // ---- verifiable transcripts
  const own = (user, studentId) => user.role === 'student' ? user.student_id : id(studentId, 'Student');

  route('GET', 'transcripts', ['admin', 'registrar', 'student'], async ({ db, user, query }) => ({
    rows: await db.query('select id, code, issued_by, issued_at, revoked_at from registrar.transcripts where student_id = $1 order by id desc', [own(user, query.studentId)]),
  }));

  route('POST', 'transcripts', ['admin', 'registrar', 'student'], async ({ db, user, body }) => {
    await rateLimit(db, `transcripts:${user.id}`, 30, 900);
    const data = await transcript(db, own(user, body.studentId));
    if (!data.terms.length) fail(409, 'There is nothing to put on a transcript yet.');
    // What a checker may see: no email address, age or attendance.
    const payload = {
      name: data.student.full_name, gpa: data.gpa, credits: data.credits, standing: data.standing,
      terms: data.terms.map(t => ({ term: t.term, gpa: t.gpa, courses: t.courses.map(c => ({ code: c.code, name: c.course_name, credits: c.credits, grade: c.letter })) })),
    };
    return db.tx(async q => {
      const code = newCode();
      await q('insert into registrar.transcripts (code, student_id, payload, issued_by) values ($1,$2,$3,$4)', [code, data.student.id, JSON.stringify(payload), user.name]);
      await log(q, user, `Issued a transcript for ${data.student.full_name}`);
      return { code };
    });
  });

  route('DELETE', 'transcripts/:id', STAFF, ({ db, user, params }) => db.tx(async q => {
    const [row] = await q('update registrar.transcripts set revoked_at = now() where id = $1 and revoked_at is null returning student_id', [params[0]]);
    if (!row) fail(404, 'No current transcript has that number.');
    await log(q, user, 'Withdrew an issued transcript');
    return { ok: true };
  }));

  // Public: anyone holding the code can check the transcript.
  route('GET', 'verify', null, async ({ db, query, ip }) => {
    await rateLimit(db, `verify:${ip}`, 30, 900);
    const code = text(query.code, 'Code', 20).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^(.{5})/, '$1-');
    const [row] = await db.query('select code, payload, issued_at, revoked_at from registrar.transcripts where code = $1', [code]);
    if (!row) fail(404, 'No transcript was issued with that code.');
    if (row.revoked_at) return { code: row.code, revoked: true, revokedAt: row.revoked_at };
    return { code: row.code, revoked: false, issuedAt: row.issued_at, transcript: row.payload };
  });
}
