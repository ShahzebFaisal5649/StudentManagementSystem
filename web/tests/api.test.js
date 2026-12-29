import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA, connectPglite, migrate } from '../server/db.js';
import { handle, readRequest } from '../server/app.js';
import { currentTerm, gpa, gradeFor } from '../public/js/rules.js';

process.env.ADMIN_SETUP_TOKEN = 'test-only-setup-token-123456';
let db, admin;

const call = async (method, path, { body, token, query, ip } = {}) => {
  const res = await handle({ method, path, body, token, query, ip }, db);
  const cookie = /registrar_session=([^;]*)/.exec(res.headers['set-cookie'] || '')?.[1];
  return { status: res.status, cookie, ...res.body };
};
const ok = async (...args) => {
  const res = await call(...args);
  assert.equal(res.status, 200, `${args[0]} ${args[1]}: ${res.error}`);
  return res;
};
const as = (token, extra = {}) => ({ token, ...extra });

before(async () => { db = await migrate(await connectPglite()); });
after(() => db.close());

test('every table is in the registrar schema and none in public', async () => {
  const rows = await db.query(`select table_schema, table_name from information_schema.tables where table_schema in ('public','registrar')`);
  assert.equal(rows.filter(r => r.table_schema === 'public').length, 0);
  assert.equal(rows.filter(r => r.table_schema === 'registrar').length, 19);
  await migrate(db); // running it again changes nothing
});

test('grades and GPA match the SQL Server views', () => {
  assert.equal(gradeFor(85).letter, 'A');
  assert.equal(gradeFor(84.99).letter, 'A-');
  assert.equal(gradeFor(49.99).letter, 'F');
  assert.equal(gradeFor(null), null);
  assert.equal(gpa([{ marks: 91, credits: 3 }, { marks: 84, credits: 4 }, { marks: 88, credits: 3 }, { marks: null, credits: 3 }]).gpa, 3.87);
});

test('the first administrator needs the setup token, and only one can be made that way', async () => {
  const body = { name: 'Test Admin', email: 'admin@example.edu', password: 'a-long-password' };
  assert.equal((await call('POST', 'setup', { body: { ...body, token: 'wrong' } })).status, 403);
  const made = await ok('POST', 'setup', { body: { ...body, token: process.env.ADMIN_SETUP_TOKEN } });
  admin = made.cookie;
  assert.equal(made.user.role, 'admin');
  assert.equal((await call('POST', 'setup', { body: { ...body, email: 'b@example.edu', token: process.env.ADMIN_SETUP_TOKEN } })).status, 409);
  assert.equal((await call('GET', 'students')).status, 401);
  assert.equal((await call('POST', 'login', { body: { email: body.email, password: 'nope-nope-nope' } })).status, 401);
  assert.equal((await ok('POST', 'login', { body })).user.email, body.email);
});

test('enrolment rules: seats, credit limit, duplicates, waitlist promotion', async () => {
  const dept = (await ok('POST', 'departments', as(admin, { body: { name: 'Physics' } }))).id;
  const course = async (code, capacity, credits = 3) => (await ok('POST', 'courses', as(admin, { body: { code, name: code, credits, capacity, department_id: dept } }))).id;
  const student = async n => (await ok('POST', 'students', as(admin, { body: { full_name: `Student ${n}`, email: `s${n}@example.edu`, age: 20 } }))).id;
  const [a, b] = [await student(1), await student(2)];
  const small = await course('PH101', 1);
  const enrol = (studentId, courseId, extra) => call('POST', 'enrollments', as(admin, { body: { studentId, courseId, term: 'Fall-2026', ...extra } }));

  assert.equal((await enrol(a, small)).status, 200);
  assert.match((await enrol(a, small)).error, /already enrolled/);
  assert.match((await enrol(b, small)).error, /full/);
  assert.equal((await enrol(b, small, { waitlist: true })).waitlisted, true);
  assert.match((await enrol(999, small)).error, /Unknown student/);
  assert.match((await enrol(a, 999)).error, /Unknown course/);

  for (let i = 1; i <= 5; i++) assert.equal((await enrol(a, await course(`PH20${i}`, 9))).status, 200);
  assert.match((await enrol(a, await course('PH299', 9))).error, /18 credit hours/);

  const roster = await ok('GET', `courses/${small}/roster`, as(admin, { query: { term: 'Fall-2026' } }));
  const seat = roster.rows[0].id;
  await ok('PUT', `enrollments/${seat}/marks`, as(admin, { body: { marks: 90 } }));
  assert.equal((await call('DELETE', `enrollments/${seat}`, as(admin))).status, 409);
  assert.equal((await call('PUT', `enrollments/${seat}/marks`, as(admin, { body: { marks: 101 } }))).status, 400);
  await ok('PUT', `enrollments/${seat}/marks`, as(admin, { body: { marks: null } }));
  assert.deepEqual((await ok('DELETE', `enrollments/${seat}`, as(admin))).promoted, ['Student 2']);

  // Raising capacity and deleting a student also free seats.
  const c = await student(3);
  await enrol(c, small, { waitlist: true });
  await ok('PUT', `courses/${small}`, as(admin, { body: { code: 'PH101', name: 'PH101', credits: 3, capacity: 2, department_id: dept } }));
  assert.equal((await ok('GET', `courses/${small}/roster`, as(admin, { query: { term: 'Fall-2026' } }))).rows.length, 2);
  await ok('DELETE', `students/${b}`, as(admin));

  assert.equal((await call('DELETE', `courses/${small}`, as(admin))).status, 409);
  assert.equal((await call('POST', 'departments', as(admin, { body: { name: 'Physics' } }))).status, 409);
  assert.equal((await call('POST', 'students', as(admin, { body: { full_name: 'Young', email: 'y@example.edu', age: 15 } }))).status, 400);
});

test('roles only reach what they should', async () => {
  const [f] = [(await ok('POST', 'faculty', as(admin, { body: { full_name: 'Teacher', email: 't@example.edu', department_id: 1 } }))).id];
  const login = async (role, extra) => {
    const body = { name: role, email: `${role}@roles.example.edu`, password: 'a-long-password', role, ...extra };
    await ok('POST', 'accounts', as(admin, { body }));
    return (await ok('POST', 'login', { body })).cookie;
  };
  const registrar = await login('registrar');
  const teacher = await login('instructor', { faculty_id: f });
  const [first] = (await ok('GET', 'students', as(admin))).rows;
  const student = await login('student', { student_id: first.id });

  await ok('GET', 'students', as(registrar));
  assert.equal((await call('GET', 'accounts', as(registrar))).status, 403);
  assert.equal((await call('GET', 'students', as(teacher))).status, 403);
  assert.equal((await ok('GET', 'courses', as(teacher))).rows.length, 0);
  assert.equal((await call('GET', `courses/1/roster`, as(teacher, { query: { term: 'Fall-2026' } }))).status, 403);
  assert.equal((await call('GET', 'students', as(student))).status, 403);
  assert.equal((await ok('GET', 'me', as(student))).student.id, first.id);

  // Deactivating an account ends its sessions.
  const account = (await ok('GET', 'accounts', as(admin))).rows.find(r => r.role === 'registrar');
  await ok('PUT', `accounts/${account.id}`, as(admin, { body: { active: false } }));
  assert.equal((await call('GET', 'students', as(registrar))).status, 401);
  const me = (await ok('GET', 'status', as(admin))).user;
  assert.equal((await call('PUT', `accounts/${me.id}`, as(admin, { body: { active: false } }))).status, 409);
});

test('import, reports and example records', async () => {
  const out = await ok('POST', 'students/import', as(admin, { body: { rows: [
    { full_name: 'New One', email: 'new1@example.edu', age: '19' }, { full_name: '', email: 'x', age: 1 }, { full_name: 'Dup', email: 'new1@example.edu', age: 19 }] } }));
  assert.equal(out.added, 1);
  assert.equal(out.skipped.length, 2);
  assert.equal((await call('POST', 'example-data', as(admin))).status, 409);

  await db.query('delete from registrar.enrollments'); await db.query('delete from registrar.courses');
  await db.query('delete from registrar.users where role <> $1', ['admin']); await db.query('delete from registrar.faculty');
  await db.query('delete from registrar.departments'); await db.query('delete from registrar.students');
  await db.query('delete from registrar.rooms');
  await ok('POST', 'example-data', as(admin));
  const report = await ok('GET', 'reports', as(admin));
  assert.ok(report.toppers.length >= 2 && report.courses.length === 7);
  const overview = await ok('GET', 'overview', as(admin));
  assert.equal(overview.counts.students, 40);
  assert.ok(overview.courses.find(c => c.code === 'CS201').waiting >= 1);
  assert.equal((await ok('GET', 'requests', as(admin))).rows.length, 2);
  assert.equal((await ok('GET', 'timetable', as(admin))).rows.length, 14);
  // The example records obey the rules: nobody has two classes at once.
  const clashes = await db.query(`select 1 from registrar.enrollments e join registrar.enrollments f on f.student_id = e.student_id and f.term = e.term and f.course_id > e.course_id
    join registrar.meetings a on a.course_id = e.course_id and a.term = e.term join registrar.meetings b on b.course_id = f.course_id and b.term = f.term
    where a.day = b.day and a.start_min < b.end_min and b.start_min < a.end_min`);
  assert.equal(clashes.length, 0);
});

test('without a database the app still answers, and says accounts are unavailable', async () => {
  const status = await handle({ method: 'GET', path: 'status' }, null);
  assert.equal(status.body.available, false);
  assert.equal((await handle({ method: 'POST', path: 'login', body: {} }, null)).status, 503);
});

test('sign-in is rate limited', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await call('POST', 'login', { body: { email: 'z@example.edu', password: 'wrong-password' }, ip: '9.9.9.9' });
  assert.equal(last.status, 429);
});

test('the path is read from the Vercel rewrite and from a direct request', async () => {
  const read = url => readRequest({ url, method: 'GET', headers: {}, socket: {} });
  assert.equal((await read('/api/index?path=courses/3/roster&term=Fall-2026')).path, 'courses/3/roster');
  assert.equal((await read('/api/index?path=courses&path=3')).path, 'courses/3');
  assert.equal((await read('/api/status')).path, 'status');
});

// ---- timetable, prerequisites, attendance, requests, transcripts
const world = {};
const account = async (role, name, extra) => {
  const body = { name, email: `${name.toLowerCase().replace(/ /g, '.')}@w.example.edu`, password: 'a-long-password', role, ...extra };
  await ok('POST', 'accounts', as(admin, { body }));
  return (await ok('POST', 'login', { body, ip: `ip-${name}` })).cookie;
};
const now = currentTerm();
const post = (token, path, body) => call('POST', path, as(token, { body }));

test('rooms and class times refuse clashes', async () => {
  await db.query('delete from registrar.enrollments'); await db.query('delete from registrar.courses');
  await db.query('delete from registrar.users where role <> $1', ['admin']); await db.query('delete from registrar.faculty');
  await db.query('delete from registrar.students'); await db.query('delete from registrar.rooms'); await db.query('delete from registrar.departments');
  const add = async (path, body) => (await ok('POST', path, as(admin, { body }))).id;
  const dept = await add('departments', { name: 'Engineering' });
  const [t1, t2] = [await add('faculty', { full_name: 'First Teacher', email: 'f1@w.example.edu', department_id: dept }), await add('faculty', { full_name: 'Second Teacher', email: 'f2@w.example.edu', department_id: dept })];
  const course = (code, faculty_id, capacity = 20) => add('courses', { code, name: code, credits: 3, capacity, department_id: dept, faculty_id });
  Object.assign(world, { dept, t1, t2, A: await course('EN101', t1), B: await course('EN102', t2), C: await course('EN201', t1), D: await course('EN103', t2) });
  world.room = await add('rooms', { name: 'North 1', capacity: 40 });
  world.other = await add('rooms', { name: 'North 2', capacity: 25 });
  world.s1 = await add('students', { full_name: 'Ada One', email: 'ada@w.example.edu', age: 20 });
  world.s2 = await add('students', { full_name: 'Ben Two', email: 'ben@w.example.edu', age: 21 });
  const meet = (courseId, roomId, start = '09:00', end = '10:30', day = 1) => post(admin, 'meetings', { courseId, roomId, start, end, day, term: now });
  assert.equal((await meet(world.A, world.room)).status, 200);
  assert.match((await meet(world.B, world.room, '10:00', '11:00')).error, /taken by EN101/);
  assert.match((await meet(world.C, world.other)).error, /is teaching EN101/);
  assert.match((await meet(world.B, world.other, '25:00', '26:00')).error, /time such as/);
  assert.equal((await meet(world.B, world.other)).status, 200);
  assert.match((await call('PUT', `courses/${world.B}`, as(admin, { body: { code: 'EN102', name: 'EN102', credits: 3, capacity: 30, department_id: dept, faculty_id: t2 } }))).error, /only holds 25/);
  assert.equal((await post(admin, 'enrollments', { studentId: world.s1, courseId: world.A, term: now })).status, 200);
  assert.match((await post(admin, 'enrollments', { studentId: world.s1, courseId: world.B, term: now })).error, /same time as EN101/);
  assert.equal((await post(admin, 'enrollments', { studentId: world.s2, courseId: world.D, term: now })).status, 200);
  assert.equal((await post(admin, 'enrollments', { studentId: world.s2, courseId: world.A, term: now })).status, 200);
  assert.match((await meet(world.D, world.other, '09:30', '10:30')).error, /EN103|taken|teaching|already/);
  assert.equal((await call('DELETE', `rooms/${world.room}`, as(admin))).status, 409);
});

test('prerequisites are enforced, can be waived, and cannot loop', async () => {
  const link = (course, requiresId) => post(admin, `courses/${course}/prerequisites`, { requiresId });
  assert.equal((await link(world.C, world.A)).status, 200);
  assert.match((await link(world.A, world.C)).error, /loop/);
  assert.match((await link(world.A, world.A)).error, /itself/);
  assert.match((await post(admin, 'enrollments', { studentId: world.s2, courseId: world.C, term: now })).error, /has not passed EN101/);
  assert.equal((await post(admin, 'enrollments', { studentId: world.s2, courseId: world.C, term: now, override: true })).status, 200);
});

test('attendance belongs to the course teacher and the enrolled students', async () => {
  world.teacher = await account('instructor', 'Teach One', { faculty_id: world.t1 });
  world.outsider = await account('instructor', 'Teach Two', { faculty_id: world.t2 });
  world.student = await account('student', 'Ada One', { student_id: world.s1 });
  world.student2 = await account('student', 'Ben Two', { student_id: world.s2 });
  world.registrar = await account('registrar', 'Reg Person');
  const today = new Date().toISOString().slice(0, 10);
  const take = (token, marks, date = today) => post(token, `courses/${world.A}/attendance`, { term: now, date, marks });
  assert.equal((await take(world.teacher, { [world.s1]: 'present', [world.s2]: 'absent' })).status, 200);
  assert.equal((await take(world.teacher, { [world.s1]: 'late' })).status, 200);
  assert.equal((await take(world.outsider, { [world.s1]: 'absent' })).status, 403);
  assert.equal((await take(world.student, { [world.s1]: 'present' })).status, 403);
  assert.equal((await take(world.teacher, { 99999: 'present' })).status, 400);
  assert.equal((await take(world.teacher, { [world.s1]: 'present' }, '2999-01-01')).status, 400);
  assert.equal((await take(world.teacher, { [world.s1]: 'present' }, '2026-02-31')).status, 400);
  const sheet = await ok('GET', `courses/${world.A}/attendance`, as(world.teacher, { query: { term: now } }));
  assert.equal(sheet.sessions.length, 1);
  assert.deepEqual(sheet.students.map(x => x.rate), [100, 0]);
  assert.equal((await call('DELETE', `attendance/${sheet.sessions[0].id}`, as(world.outsider))).status, 403);
  assert.equal((await ok('GET', 'me', as(world.student))).attendance[0].rate, 100);
  assert.equal((await call('GET', `courses/${world.A}/attendance`, as(world.student, { query: { term: now } }))).status, 403);
});

test('a dropped course leaves no attendance on the record', async () => {
  const enrolment = (await ok('GET', `courses/${world.A}/roster`, as(admin, { query: { term: now } }))).rows.find(r => r.student_id === world.s2);
  await ok('DELETE', `enrollments/${enrolment.id}`, as(admin));
  assert.deepEqual((await ok('GET', `students/${world.s2}`, as(admin))).attendance, []);
  await ok('POST', 'enrollments', as(admin, { body: { studentId: world.s2, courseId: world.A, term: now } }));
});

test('students see and change only their own requests', async () => {
  const catalogue = await ok('GET', 'catalogue', as(world.student));
  assert.equal(catalogue.rows.find(c => c.code === 'EN102').clash, 'EN101');
  assert.deepEqual(catalogue.rows.find(c => c.code === 'EN201').missing, ['EN101']);
  assert.ok(!JSON.stringify(catalogue).includes('Ben Two'));
  assert.match((await post(world.student, 'requests', { courseId: world.B, term: now, kind: 'enrol' })).error, /same time/);
  assert.match((await post(world.student, 'requests', { courseId: world.C, term: now, kind: 'enrol' })).error, /pass EN101/);
  assert.match((await post(world.student, 'requests', { courseId: world.D, term: 'Fall-2001', kind: 'enrol' })).error, /coming/);
  // A studentId in the body is ignored: the request is for the signed-in student.
  const made = await post(world.student, 'requests', { courseId: world.D, term: now, kind: 'enrol', studentId: world.s2, note: 'Please' });
  assert.equal(made.status, 200, made.error);
  assert.match((await post(world.student, 'requests', { courseId: world.D, term: now, kind: 'enrol' })).error, /already have a request/);
  assert.equal((await ok('GET', 'requests', as(world.student2))).rows.length, 0);
  assert.equal((await call('DELETE', `requests/${made.id}`, as(world.student2))).status, 404);
  assert.equal((await post(world.student, `requests/${made.id}/decide`, { approve: true })).status, 403);
  assert.equal((await post(world.teacher, `requests/${made.id}/decide`, { approve: true })).status, 403);
  assert.equal((await call('GET', 'requests', as(world.teacher))).status, 403);
  assert.match((await post(world.registrar, `requests/${made.id}/decide`, { approve: false })).error, /reason/);
  assert.ok((await ok('GET', 'notifications', as(world.registrar))).unread >= 1);
  assert.equal((await post(world.registrar, `requests/${made.id}/decide`, { approve: true })).status, 200);
  assert.equal((await post(world.registrar, `requests/${made.id}/decide`, { approve: true })).status, 409);
  const mine = await ok('GET', 'notifications', as(world.student));
  assert.ok(mine.rows.some(n => /approved/.test(n.message)));
  await ok('POST', 'notifications/read', as(world.student, { body: {} }));
  assert.equal((await ok('GET', 'notifications', as(world.student))).unread, 0);
  // Timetables are scoped by role.
  assert.deepEqual([...new Set((await ok('GET', 'timetable', as(world.student))).rows.map(r => r.code))], ['EN101']);
  assert.ok((await ok('GET', 'timetable', as(world.outsider))).rows.every(r => r.code === 'EN102'));
  for (const [token, path] of [[world.student, 'rooms'], [world.teacher, 'rooms'], [world.student, 'courses'], [world.teacher, 'reports']])
    assert.equal((await call('GET', path, as(token))).status, 403, path);
  assert.equal((await post(world.student, 'meetings', {})).status, 403);
  assert.equal((await post(world.teacher, 'courses', {})).status, 403);
});

test('transcripts can be checked by code, only issued for yourself, and withdrawn', async () => {
  const roster = await ok('GET', `courses/${world.A}/roster`, as(admin, { query: { term: now } }));
  await ok('PUT', `enrollments/${roster.rows.find(r => r.student_id === world.s1).id}/marks`, as(world.teacher, { body: { marks: 88 } }));
  const issued = await post(world.student, 'transcripts', { studentId: world.s2 });
  assert.equal(issued.status, 200, issued.error);
  const checked = await ok('GET', 'verify', { query: { code: issued.code.toLowerCase().replace('-', '') }, ip: 'v1' });
  assert.equal(checked.transcript.name, 'Ada One');
  assert.equal(checked.transcript.gpa, 4);
  assert.ok(!JSON.stringify(checked).includes('@'));
  assert.equal((await call('GET', 'verify', { query: { code: 'AAAAA-AAAAA' }, ip: 'v1' })).status, 404);
  const passedRequest = await post(world.student, 'requests', { courseId: world.A, term: `Fall-${Number(now.slice(-4)) + 1}`, kind: 'enrol' });
  assert.match(passedRequest.error, /already passed/);
  assert.equal((await call('GET', 'transcripts', as(world.teacher))).status, 403);
  assert.equal((await ok('GET', 'transcripts', as(world.student2, { query: { studentId: world.s1 } }))).rows.length, 0);
  const [row] = (await ok('GET', 'transcripts', as(admin, { query: { studentId: world.s1 } }))).rows;
  assert.equal((await call('DELETE', `transcripts/${row.id}`, as(world.student))).status, 403);
  await ok('DELETE', `transcripts/${row.id}`, as(world.registrar));
  const after = await ok('GET', 'verify', { query: { code: issued.code }, ip: 'v1' });
  assert.equal(after.revoked, true);
  assert.equal(after.transcript, undefined);
});

test('course changes cannot break enrolments, linked teachers stay, and huge ids are refused', async () => {
  const body = { code: 'EN101', name: 'EN101', credits: 3, capacity: 1, department_id: world.dept, faculty_id: world.t1 };
  assert.match((await call('PUT', `courses/${world.A}`, as(admin, { body }))).error, /students are enrolled/);
  assert.match((await call('DELETE', `faculty/${world.t1}`, as(admin))).error, /signs in with this record/);
  assert.equal((await call('GET', 'students/99999999999', as(admin))).status, 404);
});

test('an older version 1 database is upgraded in place', async () => {
  const old = await connectPglite();
  await old.query('create schema registrar');
  for (const statement of SCHEMA.slice(0, 11)) await old.query(statement);
  await old.query('insert into registrar.meta (id, version) values (1, 1)');
  await old.query(`insert into registrar.departments (name) values ('Kept')`);
  await migrate(old);
  assert.equal((await old.query('select version from registrar.meta'))[0].version, 2);
  assert.equal((await old.query('select count(*)::int as n from registrar.requests'))[0].n, 0);
  assert.equal((await old.query('select name from registrar.departments'))[0].name, 'Kept');
  await old.close();
});
