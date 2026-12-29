// The signed-in register, and the router that chooses between it and the public screens.
import { h, api, toast, formDialog, confirmDialog, csv, parseCsv, count, head, button, empty, table, section, select, when, attempt } from './ui.js';
import { landing, signIn, verify, brand, reveal } from './public.js';
import { ctx, staff } from './context.js';
import { course } from './course.js';
import * as campus from './campus.js';
import { currentTerm } from './rules.js';

const root = document.getElementById('root');
let status, reportTerm = '';
const state = { term: '' };

const send = (path, method, body) => api(path, { method, body });
const fixed = v => v === null || v === undefined ? '-' : v.toFixed(2);

const NAV = {
  admin: [['overview', 'Overview'], ['students', 'Students'], ['courses', 'Courses'], ['timetable', 'Timetable'], ['requests', 'Requests'], ['reports', 'Reports'], ['people', 'Departments and rooms'], ['accounts', 'Accounts'], ['activity', 'Activity'], ['settings', 'Settings']],
  registrar: [['overview', 'Overview'], ['students', 'Students'], ['courses', 'Courses'], ['timetable', 'Timetable'], ['requests', 'Requests'], ['reports', 'Reports'], ['people', 'Departments and rooms'], ['settings', 'Settings']],
  instructor: [['courses', 'My courses'], ['timetable', 'Timetable'], ['settings', 'Settings']],
  student: [['me', 'My record'], ['register', 'Register'], ['timetable', 'Timetable'], ['requests', 'My requests'], ['settings', 'Settings']],
};

const fill = (enrolled, capacity) => h('div', { class: enrolled >= capacity ? 'fill full' : 'fill', role: 'img', 'aria-label': `${enrolled} of ${capacity} seats taken` },
  h('i', { style: { width: `${Math.min(100, enrolled / capacity * 100)}%` } }));
const termPicker = (terms, current, onchange, all) => terms.length ? select('Term', [...(all ? [['', 'All terms']] : []), ...terms.map(t => [t, t])], current, onchange) : null;

// ---- screens
const screens = {
  async overview(page) {
    const data = await api('overview', { query: { term: state.term } });
    if (!data.counts.departments && !data.counts.students) {
      page.append(head('Overview'), empty('This register is empty. Start with a department, then add courses and students.',
        h('a', { class: 'btn primary', href: '#/people' }, 'Add a department'),
        ctx.user.role === 'admin' && button('Add example records', async e => {
          e.target.disabled = true;
          try { await send('example-data', 'POST'); toast('Example records added.'); ctx.render(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
        })));
      return;
    }
    const c = data.counts;
    const { rows: asked } = await api('requests');
    const pending = asked.filter(r => r.status === 'pending');
    page.append(
      head('Overview', new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
        termPicker(data.terms, data.term, t => { state.term = t; ctx.render(); })),
      h('dl', { class: 'stats' }, [['Students', c.students], ['Courses', c.courses], ['Enrolments', c.enrollments], ['Awaiting marks', c.ungraded]]
        .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, count(v))))),
      h('div', { class: 'split' },
        section(data.term ? `Seats in ${data.term}` : 'Seats', data.courses.length ? h('ul', { class: 'seatlist' }, data.courses.map(x => h('li', null,
          h('a', { href: `#/course/${x.id}` }, h('b', null, x.code), h('span', null, x.name)), fill(x.enrolled, x.capacity),
          h('em', null, `${x.enrolled}/${x.capacity}${x.waiting ? `, ${x.waiting} waiting` : ''}`)))) : empty('No courses yet.', h('a', { class: 'btn', href: '#/courses' }, 'Add a course'))),
        h('div', null,
          section('Waiting for an answer', pending.length ? h('ul', { class: 'log' }, pending.slice(0, 5).map(r => h('li', null, h('a', { href: '#/requests' }, `${r.full_name}: ${r.kind === 'drop' ? 'drop' : 'join'} ${r.code}`), h('em', null, r.term))))
            : h('p', { class: 'muted' }, 'No requests are waiting.')),
          section('Recent activity', h('ul', { class: 'log' }, data.recent.map(r => h('li', null, h('span', null, r.action), h('em', null, `${r.actor}, ${when(r.at)}`))))))));
  },

  async students(page) {
    const list = h('div');
    let rows = [], timer;
    const load = async (q = '') => {
      ({ rows } = await api('students', { query: { q } }));
      list.replaceChildren(table([
        ['Name', s => h('a', { href: `#/student/${s.id}` }, s.full_name)], ['Email', s => s.email], ['Age', s => s.age],
        ['Courses', s => s.courses], ['GPA', s => fixed(s.gpa)],
        ['', s => h('div', { class: 'row-actions' }, button('Edit', () => editStudent(s), 'small'),
          button('Delete', () => confirmDialog(`Delete ${s.full_name}?`, 'Their enrolments, marks, attendance, transcripts and any account linked to them are deleted too. This cannot be undone.', 'Delete student',
            async () => { await send(`students/${s.id}`, 'DELETE'); toast('Student deleted.'); ctx.render(); }), 'small danger'))],
      ], rows, q ? 'No student matches that search.' : 'No students yet. Add one, or import a CSV file.'));
    };
    page.append(head('Students', 'Names, emails, courses and GPA',
      button('Export CSV', () => rows.length ? csv('students.csv', [['full_name', 'email', 'age', 'courses', 'gpa'], ...rows.map(s => [s.full_name, s.email, s.age, s.courses, s.gpa ?? ''])]) : toast('There is nothing to export yet.', true)),
      button('Import CSV', importStudents), button('New student', () => editStudent(), 'primary')),
    h('input', { type: 'search', class: 'search', placeholder: 'Search by name or email', 'aria-label': 'Search students',
      oninput: e => { clearTimeout(timer); timer = setTimeout(() => load(e.target.value).catch(err => toast(err.message, true)), 220); } }),
    list);
    await load();
  },

  async student(page, sid) { await campus.record(page, await api(`students/${sid}`)); },
  async me(page) { await campus.record(page, await api('me')); },
  timetable: page => campus.timetable(page),
  register: page => campus.register(page),
  requests: page => campus.requests(page),
  course: (page, cid) => course(page, cid, state),

  async courses(page) {
    const data = await api('courses', { query: { term: state.term } });
    const refs = staff() ? await lookups() : null;
    page.append(head(ctx.user.role === 'instructor' ? 'My courses' : 'Courses', data.term ? `Seats shown for ${data.term}` : null,
      termPicker(data.terms, data.term, t => { state.term = t; ctx.render(); }),
      staff() && button('New course', () => editCourse(refs), 'primary')));
    if (!data.rows.length) {
      page.append(empty(ctx.user.role === 'instructor' ? 'No courses are assigned to you yet.' : 'No courses yet. Add a department first, then a course.'));
      return;
    }
    page.append(h('div', { class: 'catalogue' }, data.rows.map(c => h('article', null,
      h('header', null, h('b', null, c.code), h('span', null, `${c.credits} credit hours`)),
      h('h2', null, h('a', { href: `#/course/${c.id}` }, c.name)),
      h('p', { class: 'muted' }, `${c.department}${c.teacher ? `, ${c.teacher}` : ', no teacher'}`),
      fill(c.enrolled, c.capacity),
      h('p', null, `${c.enrolled} of ${c.capacity} seats`, c.waiting ? `, ${c.waiting} waiting` : ''),
      h('footer', null, h('a', { class: 'btn small', href: `#/course/${c.id}` }, 'Open'),
        staff() && button('Edit', () => editCourse(refs, c), 'small'),
        staff() && button('Delete', () => confirmDialog(`Delete ${c.code}?`, 'Only a course with no enrolments can be deleted.', 'Delete course',
          async () => { await send(`courses/${c.id}`, 'DELETE'); toast('Course deleted.'); ctx.render(); }), 'small danger'))))));
  },

  async reports(page) {
    const data = await api('reports', { query: { term: reportTerm } });
    page.append(head('Reports', 'Grades, results, toppers and standing', termPicker(data.terms, data.term, t => { reportTerm = t; ctx.render(); }, true),
      button('Export course results', () => csv('course-results.csv', [['code', 'course', 'enrolled', 'graded', 'average', 'failed'], ...data.courses.map(c => [c.code, c.name, c.enrolled, c.graded, c.average ?? '', c.failed])])),
      button('Print', () => print())));
    if (!data.courses.length) { page.append(empty('Reports appear once students are enrolled.')); return; }
    const graded = data.distribution.reduce((n, d) => n + d.count, 0), most = Math.max(1, ...data.distribution.map(d => d.count));
    page.append(
      section('Grade distribution', graded ? h('ol', { class: 'chart', 'aria-label': `${graded} graded results` }, data.distribution.map((d, i) => h('li', null,
        h('span', null, d.count), h('i', { style: { height: `${d.count / most * 100}%`, '--i': i } }), h('b', null, d.letter)))) : h('p', { class: 'muted' }, 'No marks recorded yet.')),
      section('Course results', table([['Code', c => c.code], ['Course', c => c.name], ['Enrolled', c => c.enrolled], ['Graded', c => c.graded], ['Average', c => fixed(c.average)], ['Failed', c => c.failed]], data.courses, 'No results.')),
      section('Department toppers', data.toppers.length ? h('div', { class: 'catalogue' }, data.toppers.map(d => h('article', null, h('h3', null, d.department),
        h('ol', { class: 'ranking' }, d.students.map(s => h('li', null, h('b', null, s.position), h('a', { href: `#/student/${s.studentId}` }, s.name), h('span', null, s.gpa.toFixed(2)))))))) : h('p', { class: 'muted' }, 'No graded results yet.')),
      section('Academic standing (all terms)', table([['Student', s => h('a', { href: `#/student/${s.studentId}` }, s.name)], ['Credits', s => s.credits], ['GPA', s => s.gpa.toFixed(2)], ['Standing', s => h('span', { class: s.gpa < 2 ? 'flag' : '' }, s.standing)]], data.standings, 'No graded students yet.')));
  },

  async people(page) {
    const [departments, faculty, rooms] = await Promise.all([api('departments'), api('faculty'), api('rooms')]);
    const del = (path, name) => button('Delete', () => confirmDialog(`Delete ${name}?`, 'Records that are still in use cannot be deleted.', 'Delete', async () => { await send(path, 'DELETE'); toast('Deleted.'); ctx.render(); }), 'small danger');
    const editDepartment = d => formDialog({ title: d ? 'Edit department' : 'New department', fields: [{ name: 'name', label: 'Department name', value: d?.name }],
      submit: async v => { await send(d ? `departments/${d.id}` : 'departments', d ? 'PUT' : 'POST', v); toast('Saved.'); ctx.render(); } });
    const editRoom = r => formDialog({ title: r ? 'Edit room' : 'New room', fields: [{ name: 'name', label: 'Room name', value: r?.name }, { name: 'capacity', label: 'Seats', type: 'number', min: 1, max: 2000, value: r?.capacity ?? 30 }],
      submit: async v => { await send(r ? `rooms/${r.id}` : 'rooms', r ? 'PUT' : 'POST', { ...v, capacity: Number(v.capacity) }); toast('Saved.'); ctx.render(); } });
    const editFaculty = f => {
      if (!departments.rows.length) return toast('Add a department first.', true);
      formDialog({ title: f ? 'Edit faculty member' : 'New faculty member', fields: [
        { name: 'full_name', label: 'Name', value: f?.full_name }, { name: 'email', label: 'Email', type: 'email', value: f?.email },
        { name: 'department_id', label: 'Department', options: departments.rows.map(d => [d.id, d.name]), value: f?.department_id }],
      submit: async v => { await send(f ? `faculty/${f.id}` : 'faculty', f ? 'PUT' : 'POST', { ...v, department_id: Number(v.department_id) }); toast('Saved.'); ctx.render(); } });
    };
    page.append(head('Departments and rooms', 'Departments, faculty and teaching rooms', button('New room', () => editRoom()), button('New faculty member', () => editFaculty()), button('New department', () => editDepartment(), 'primary')),
      section('Departments', table([['Name', d => d.name], ['Courses', d => d.courses], ['Faculty', d => d.faculty], ['', d => h('div', { class: 'row-actions' }, button('Edit', () => editDepartment(d), 'small'), del(`departments/${d.id}`, d.name))]], departments.rows, 'No departments yet.')),
      section('Faculty', table([['Name', f => f.full_name], ['Email', f => f.email], ['Department', f => f.department], ['', f => h('div', { class: 'row-actions' }, button('Edit', () => editFaculty(f), 'small'), del(`faculty/${f.id}`, f.full_name))]], faculty.rows, 'No faculty yet.')),
      section('Rooms', table([['Name', r => r.name], ['Seats', r => r.capacity], ['Class times', r => r.meetings], ['', r => h('div', { class: 'row-actions' }, button('Edit', () => editRoom(r), 'small'), del(`rooms/${r.id}`, r.name))]], rooms.rows, 'No rooms yet. Add one before setting class times.')));
  },

  async accounts(page) {
    const [{ rows }, students, faculty] = await Promise.all([api('accounts'), api('students'), api('faculty')]);
    const create = () => {
      const form = formDialog({ title: 'New account', note: 'Give the person their password yourself. No email is sent.', action: 'Create account', fields: [
        { name: 'name', label: 'Name' }, { name: 'email', label: 'Email', type: 'email' },
        { name: 'role', label: 'Role', options: [['registrar', 'Registrar'], ['instructor', 'Teacher'], ['student', 'Student'], ['admin', 'Administrator']] },
        { name: 'faculty_id', label: 'Faculty record', required: false, options: faculty.rows.map(f => [f.id, f.full_name]) },
        { name: 'student_id', label: 'Student record', required: false, options: students.rows.map(s => [s.id, `${s.full_name} (${s.email})`]) },
        { name: 'password', label: 'Password', type: 'password', minLength: 10, autocomplete: 'new-password', hint: '10 characters or more' }],
      submit: async v => { await send('accounts', 'POST', { ...v, faculty_id: Number(v.faculty_id) || null, student_id: Number(v.student_id) || null }); toast('Account created.'); ctx.render(); } });
      const role = form.elements.role;
      const show = () => {
        form.querySelector('[data-field=faculty_id]').hidden = role.value !== 'instructor';
        form.querySelector('[data-field=student_id]').hidden = role.value !== 'student';
      };
      role.addEventListener('change', show);
      show();
    };
    page.append(head('Accounts', 'Who can sign in, and as what', button('New account', create, 'primary')),
      table([['Name', a => a.name], ['Email', a => a.email], ['Role', a => a.role === 'instructor' ? 'teacher' : a.role], ['State', a => a.active ? 'Active' : 'Switched off'],
        ['', a => a.id === ctx.user.id ? 'You' : h('div', { class: 'row-actions' },
          button('Reset password', () => formDialog({ title: `New password for ${a.name}`, fields: [{ name: 'password', label: 'Password', type: 'password', minLength: 10, autocomplete: 'new-password' }], submit: async v => { await send(`accounts/${a.id}`, 'PUT', v); toast('Password changed.'); } }), 'small'),
          button(a.active ? 'Switch off' : 'Switch on', () => attempt(async () => { await send(`accounts/${a.id}`, 'PUT', { active: !a.active }); ctx.render(); }), 'small'))]], rows, 'No accounts.'));
  },

  async activity(page) {
    const { rows } = await api('audit');
    page.append(head('Activity', 'The last 200 changes', button('Export CSV', () => csv('activity.csv', [['time', 'who', 'what'], ...rows.map(r => [r.at, r.actor, r.action])]))),
      table([['When', r => when(r.at)], ['Who', r => r.actor], ['What happened', r => r.action]], rows, 'Nothing has happened yet.'));
  },

  async settings(page) {
    const user = ctx.user;
    page.append(head('Settings'), h('div', { class: 'sheet' }, h('h2', null, user.name), h('p', { class: 'muted' }, `${user.email}, ${user.role === 'instructor' ? 'teacher' : user.role}`),
      h('div', { class: 'actions' }, button('Change password', () => formDialog({ title: 'Change password', fields: [
        { name: 'current', label: 'Current password', type: 'password', autocomplete: 'current-password' },
        { name: 'next', label: 'New password', type: 'password', minLength: 10, autocomplete: 'new-password' }],
      submit: async v => { await send('password', 'POST', v); toast('Password changed. Other sessions were signed out.'); } })), button('Sign out', signOut))));
  },
};

const lookups = async () => {
  const [departments, faculty] = await Promise.all([api('departments'), api('faculty')]);
  return { departments: departments.rows, faculty: faculty.rows };
};

function editStudent(s) {
  formDialog({ title: s ? 'Edit student' : 'New student', fields: [
    { name: 'full_name', label: 'Name', value: s?.full_name }, { name: 'email', label: 'Email', type: 'email', value: s?.email },
    { name: 'age', label: 'Age', type: 'number', min: 16, max: 120, value: s?.age }],
  submit: async v => { await send(s ? `students/${s.id}` : 'students', s ? 'PUT' : 'POST', { ...v, age: Number(v.age) }); toast('Saved.'); ctx.render(); } });
}

function importStudents() {
  const form = formDialog({ title: 'Import students', note: 'CSV with a header row: full_name,email,age. Choose a file or paste the rows.', action: 'Import', fields: [
    { name: 'file', label: 'CSV file', type: 'file', required: false }, { name: 'text', label: 'Rows', type: 'textarea', placeholder: 'full_name,email,age' }],
  submit: async v => {
    const [header, ...lines] = parseCsv(v.text);
    const names = (header || []).map(x => x.trim().toLowerCase());
    if (!['full_name', 'email', 'age'].every(n => names.includes(n))) throw new Error('The first row must name the columns full_name, email and age.');
    const out = await send('students/import', 'POST', { rows: lines.map(l => Object.fromEntries(names.map((n, i) => [n, l[i]?.trim()]))) });
    toast(`${out.added} added${out.skipped.length ? `, ${out.skipped.length} skipped. ${out.skipped[0]}` : '.'}`, out.skipped.length > 0);
    ctx.render();
  } });
  form.elements.file.accept = '.csv,text/csv';
  form.elements.file.addEventListener('change', async e => { const f = e.target.files[0]; if (f) form.elements.text.value = await f.text(); });
}

function editCourse(refs, c) {
  if (!refs.departments.length) return toast('Add a department first.', true);
  formDialog({ title: c ? `Edit ${c.code}` : 'New course', fields: [
    { name: 'code', label: 'Course code', value: c?.code, placeholder: 'CS101' }, { name: 'name', label: 'Course name', value: c?.name },
    { name: 'credits', label: 'Credit hours', type: 'number', min: 1, max: 6, value: c?.credits ?? 3 },
    { name: 'capacity', label: 'Seats', type: 'number', min: 1, max: 1000, value: c?.capacity ?? 30 },
    { name: 'department_id', label: 'Department', options: refs.departments.map(d => [d.id, d.name]), value: c?.department_id },
    { name: 'faculty_id', label: 'Teacher', required: false, options: [['', 'No teacher'], ...refs.faculty.map(f => [f.id, f.full_name])], value: c?.faculty_id ?? '' }],
  submit: async v => {
    await send(c ? `courses/${c.id}` : 'courses', c ? 'PUT' : 'POST', { ...v, credits: Number(v.credits), capacity: Number(v.capacity), department_id: Number(v.department_id), faculty_id: Number(v.faculty_id) || null });
    toast('Saved.'); ctx.render();
  } });
}

// Ctrl or Cmd K: jump to any screen, course or student.
async function palette() {
  if (document.querySelector('dialog')) return;
  const items = NAV[ctx.user.role].map(([k, label]) => [label, `#/${k}`, 'Screen']);
  try {
    if (ctx.user.role !== 'student') items.push(...(await api('courses')).rows.map(c => [`${c.code} ${c.name}`, `#/course/${c.id}`, 'Course']));
    if (staff()) items.push(...(await api('students')).rows.map(s => [s.full_name, `#/student/${s.id}`, 'Student']));
  } catch (e) { return toast(e.message, true); }
  const list = h('ul', { class: 'results' });
  let shown = [], at = 0;
  const go = hash => { dialog.close(); location.hash = hash; };
  const paint = () => list.replaceChildren(...(shown.length ? shown.map(([label, hash, kind], i) => h('li', null,
    h('button', { type: 'button', class: i === at ? 'at' : '', onclick: () => go(hash) }, h('span', null, label), h('em', null, kind)))) : [h('li', { class: 'muted' }, 'No match.')]));
  const filter = q => { shown = items.filter(i => i[0].toLowerCase().includes(q.toLowerCase())).slice(0, 8); at = 0; paint(); };
  const dialog = h('dialog', { class: 'palette', onclose: () => dialog.remove() },
    h('input', { type: 'search', placeholder: 'Find a student, course or screen', 'aria-label': 'Search everything', autofocus: true,
      oninput: e => filter(e.target.value),
      onkeydown: e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % (shown.length || 1); paint(); }
        if (e.key === 'Enter' && shown[at]) { e.preventDefault(); go(shown[at][1]); }
      } }), list);
  document.body.append(dialog);
  dialog.showModal();
  filter('');
}

async function notices() {
  if (document.querySelector('dialog')) return;
  const data = await api('notifications');
  const dialog = h('dialog', { class: 'notices', onclose: () => dialog.remove() },
    h('h2', null, 'Notices'),
    data.rows.length ? h('ul', null, data.rows.map(n => h('li', { class: n.read_at ? '' : 'new' },
      h('a', { href: n.link || '#/', onclick: () => dialog.close() }, n.message), h('time', null, when(n.created_at)))))
      : h('p', { class: 'muted' }, 'Nothing yet. Enrolments, marks and answers to requests appear here.'),
    h('div', { class: 'actions' }, button('Close', () => dialog.close())));
  document.body.append(dialog);
  dialog.showModal();
  if (data.unread) { await send('notifications/read', 'POST'); badge(); }
}

async function badge() {
  try {
    const { unread } = await api('notifications');
    for (const el of document.querySelectorAll('.bell b')) { el.textContent = unread; el.hidden = !unread; }
  } catch { /* the screen itself reports an ended session */ }
}

async function signOut() {
  try { await send('logout', 'POST'); } catch { /* the session may already be gone */ }
  ctx.user = null; state.term = ''; reportTerm = ''; campus.reset();
  location.hash = '#/';
  await refresh();
}

function shell(current) {
  const user = ctx.user;
  const nav = h('nav', { 'aria-label': 'Sections' }, NAV[user.role].map(([k, label]) =>
    h('a', { href: `#/${k}`, 'aria-current': current === k ? 'page' : null }, label)));
  const page = h('main', { id: 'main', class: 'page', tabIndex: -1 });
  root.replaceChildren(h('div', { class: 'app' },
    h('aside', null, brand(), nav, h('div', { class: 'who' },
      h('button', { type: 'button', class: 'bell btn small', onclick: () => attempt(notices) }, 'Notices ', h('b', { hidden: true })),
      button('Search  Ctrl K', palette, 'small search-btn'),
      h('p', null, user.name, h('button', { type: 'button', class: 'link', onclick: signOut }, 'Sign out')))),
    page));
  nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  badge();
  return page;
}

let generation = 0;
async function render() {
  if (!status) return; // the first answer from the server draws the screen
  const [, name = '', arg] = location.hash.split('/');
  const run = ++generation;
  if (name === 'verify' && status.available) return verify(root, arg);
  const user = ctx.user;
  if (!user) {
    if (name === 'login' && status.available) return signIn(root, { setup: false }, entered);
    if (name === 'setup' && status.needsSetup) return signIn(root, { setup: true, setupEnabled: status.setupEnabled }, entered);
    return landing(root, status);
  }
  const allowed = [...NAV[user.role].map(n => n[0]), ...(user.role !== 'student' ? ['course'] : []), ...(staff() ? ['student'] : [])];
  const screen = allowed.includes(name) ? name : NAV[user.role][0][0];
  const page = shell(screen === 'course' ? 'courses' : screen === 'student' ? 'students' : screen);
  const holder = h('div', { class: 'loading' }, 'Loading...');
  page.append(holder);
  const body = h('div', { class: 'enter' });
  try { await screens[screen](body, Number(arg)); }
  catch (e) {
    if (e.status === 401) { ctx.user = null; toast('Your session ended. Sign in again.', true); return refresh(); }
    body.replaceChildren(empty(e.message, button('Try again', render)));
  }
  if (run !== generation) return;
  holder.replaceWith(body);
  reveal(body);
}
ctx.render = render;

function entered(data) {
  ctx.user = data.user;
  status.needsSetup = false;
  location.hash = `#/${NAV[data.user.role][0][0]}`;
  render();
}

async function refresh() {
  try { status = await api('status'); } catch { status = { available: false, user: null }; }
  ctx.user = status.user;
  await render();
}

addEventListener('hashchange', () => { document.querySelectorAll('dialog').forEach(d => d.close()); render(); scrollTo(0, 0); });
addEventListener('keydown', e => { if (ctx.user && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette(); } });
refresh();
