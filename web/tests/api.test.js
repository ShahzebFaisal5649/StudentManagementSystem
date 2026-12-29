import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connectPglite, migrate } from '../server/db.js';
import { handle, readRequest } from '../server/app.js';
import { gpa, gradeFor } from '../public/js/rules.js';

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
  assert.equal(rows.filter(r => r.table_schema === 'registrar').length, 11);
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
  await ok('POST', 'example-data', as(admin));
  const report = await ok('GET', 'reports', as(admin));
  assert.ok(report.toppers.length >= 2 && report.courses.length === 6);
  assert.equal(report.distribution.reduce((n, d) => n + d.count, 0), 21);
  const overview = await ok('GET', 'overview', as(admin));
  assert.equal(overview.counts.students, 10);
  assert.equal(overview.courses.find(c => c.code === 'CS201').waiting, 1);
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
