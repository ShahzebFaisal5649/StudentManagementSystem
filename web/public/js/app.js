// The signed-in register, and the router that chooses between it and the public screens.
import { h, api, toast, formDialog, confirmDialog, csv, parseCsv, count } from './ui.js';
import { landing, signIn, brand, reveal } from './public.js';
import { towers } from './towers.js';
import { MAX_CREDITS, TERM, termOrder } from './rules.js';

const root = document.getElementById('root');
let status, user, term = '', reportTerm = '';

const send = (path, method, body) => api(path, { method, body });
const date = v => new Date(v).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dash = v => v === null || v === undefined ? '-' : v;
const fixed = v => v === null || v === undefined ? '-' : v.toFixed(2);
const staff = () => user.role === 'admin' || user.role === 'registrar';

const NAV = {
  admin: [['overview', 'Overview'], ['students', 'Students'], ['courses', 'Courses'], ['reports', 'Reports'], ['people', 'Departments and faculty'], ['accounts', 'Accounts'], ['activity', 'Activity'], ['settings', 'Settings']],
  registrar: [['overview', 'Overview'], ['students', 'Students'], ['courses', 'Courses'], ['reports', 'Reports'], ['people', 'Departments and faculty'], ['settings', 'Settings']],
  instructor: [['courses', 'My courses'], ['settings', 'Settings']],
  student: [['me', 'My record'], ['settings', 'Settings']],
};

const head = (title, ...actions) => h('div', { class: 'page-head' }, h('h1', null, title), h('div', { class: 'actions' }, actions));
const button = (label, onclick, kind = '') => h('button', { class: `btn ${kind}`, type: 'button', onclick }, label);
const empty = (message, ...actions) => h('div', { class: 'empty' }, h('p', null, message), h('div', { class: 'actions' }, actions));
function table(columns, rows, none) {
  if (!rows.length) return empty(none);
  return h('div', { class: 'scroll' }, h('table', null,
    h('thead', null, h('tr', null, columns.map(([label]) => h('th', { scope: 'col' }, label)))),
    h('tbody', null, rows.map((row, i) => h('tr', { style: { '--i': Math.min(i, 14) } }, columns.map(([label, cell]) => h('td', { 'data-label': label }, cell(row))))))));
}
const seats = c => {
  const total = Math.min(c.capacity, 30);
  const used = Math.round(c.enrolled / c.capacity * total);
  return h('div', { class: c.enrolled >= c.capacity ? 'seats full' : 'seats', role: 'img', 'aria-label': `${c.enrolled} of ${c.capacity} seats taken` },
    Array.from({ length: total }, (_, i) => h('i', { class: i < used ? 'on' : '' })));
};
const termPicker = (terms, current, onchange, all) => {
  const select = h('select', { 'aria-label': 'Term', onchange: () => onchange(select.value) },
    all && h('option', { value: '' }, 'All terms'), terms.map(t => h('option', { value: t }, t)));
  select.value = current;
  return terms.length ? select : null;
};
const nextTerms = terms => {
  const year = new Date().getFullYear();
  return [...new Set([...terms, ...[year, year + 1].flatMap(y => [`Spring-${y}`, `Summer-${y}`, `Fall-${y}`])])].sort((a, b) => termOrder(a) - termOrder(b));
};

// ---- screens
const screens = {
  async overview(page) {
    const data = await api('overview', { query: { term } });
    if (!data.counts.departments && !data.counts.students) {
      page.append(head('Overview'), empty('This register is empty. Start with a department, then add courses and students.',
        h('a', { class: 'btn primary', href: '#/people' }, 'Add a department'),
        user.role === 'admin' && button('Add example records', async e => {
          e.target.disabled = true;
          try { await send('example-data', 'POST'); toast('Example records added.'); render(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
        })));
      return;
    }
    const c = data.counts;
    page.append(
      head('Overview', termPicker(data.terms, data.term, t => { term = t; render(); }), h('a', { class: 'btn primary', href: '#/students' }, 'Students')),
      h('dl', { class: 'stats' }, [['Students', c.students], ['Courses', c.courses], ['Enrolments', c.enrollments], ['Awaiting marks', c.ungraded]]
        .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, count(v))))),
      h('section', { class: 'card' }, h('h2', null, data.term ? `Seats in ${data.term}` : 'Seats'),
        towers(data.courses.map(x => ({ label: x.code, value: x.enrolled, max: x.capacity, note: `${x.name}, ${x.enrolled} of ${x.capacity} seats${x.waiting ? `, ${x.waiting} waiting` : ''}`, onclick: () => { location.hash = `#/course/${x.id}`; } })), { label: 'Seats taken in each course' }),
        h('p', { class: 'legend' }, h('i', { class: 'k-on' }), 'Taken', h('i', { class: 'k-full' }), 'Course full', h('i', { class: 'k-free' }), 'Free')),
      h('section', { class: 'card' }, h('h2', null, 'Recent activity'),
        h('ul', { class: 'log' }, data.recent.map(r => h('li', null, h('time', null, date(r.at)), h('span', null, r.action), h('em', null, r.actor))))));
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
          button('Delete', () => confirmDialog(`Delete ${s.full_name}?`, 'Their enrolments and marks are deleted too. This cannot be undone.', 'Delete student',
            async () => { await send(`students/${s.id}`, 'DELETE'); toast('Student deleted.'); render(); }), 'small danger'))],
      ], rows, q ? 'No student matches that search.' : 'No students yet. Add one, or import a CSV file.'));
    };
    page.append(head('Students',
      button('Export CSV', () => rows.length ? csv('students.csv', [['full_name', 'email', 'age', 'courses', 'gpa'], ...rows.map(s => [s.full_name, s.email, s.age, s.courses, s.gpa ?? ''])]) : toast('There is nothing to export yet.', true)),
      button('Import CSV', importStudents), button('New student', () => editStudent(), 'primary')),
    h('input', { type: 'search', class: 'search', placeholder: 'Search by name or email', 'aria-label': 'Search students',
      oninput: e => { clearTimeout(timer); timer = setTimeout(() => load(e.target.value).catch(err => toast(err.message, true)), 220); } }),
    list);
    await load();
  },

  async student(page, sid) {
    const data = await api(`students/${sid}`);
    record(page, data, true);
  },

  async me(page) { record(page, await api('me'), false); },

  async courses(page) {
    const data = await api('courses', { query: { term } });
    const refs = staff() ? await lookups() : null;
    page.append(head(user.role === 'instructor' ? 'My courses' : 'Courses',
      termPicker(data.terms, data.term, t => { term = t; render(); }),
      staff() && button('New course', () => editCourse(refs), 'primary')));
    if (!data.rows.length) {
      page.append(empty(user.role === 'instructor' ? 'No courses are assigned to you yet.' : 'No courses yet. Add a department first, then a course.'));
      return;
    }
    page.append(h('div', { class: 'grid' }, data.rows.map((c, i) => h('article', { class: 'card course', style: { '--i': Math.min(i, 14) } },
      h('header', null, h('b', null, c.code), h('span', null, `${c.credits} cr`)),
      h('h2', null, h('a', { href: `#/course/${c.id}` }, c.name)),
      h('p', { class: 'muted' }, `${c.department}${c.teacher ? `, ${c.teacher}` : ', no teacher'}`),
      seats(c),
      h('p', null, `${c.enrolled} of ${c.capacity} seats`, c.waiting ? `, ${c.waiting} waiting` : ''),
      staff() && h('div', { class: 'row-actions' }, button('Edit', () => editCourse(refs, c), 'small'),
        button('Delete', () => confirmDialog(`Delete ${c.code}?`, 'Only a course with no enrolments can be deleted.', 'Delete course',
          async () => { await send(`courses/${c.id}`, 'DELETE'); toast('Course deleted.'); render(); }), 'small danger'))))));
  },

  async course(page, cid) {
    const all = await api('courses', { query: { term } });
    const c = all.rows.find(r => r.id === cid);
    if (!c) { page.append(empty('That course is not available to you.', h('a', { class: 'btn', href: '#/courses' }, 'All courses'))); return; }
    const t = term && TERM.test(term) ? term : all.term || `Fall-${new Date().getFullYear()}`;
    const data = await api(`courses/${cid}/roster`, { query: { term: t } });
    page.append(head(`${c.code}: ${c.name}`,
      termPicker(nextTerms(all.terms), t, v => { term = v; render(); }),
      button('Export CSV', () => csv(`${c.code}-${t}.csv`, [['student', 'marks', 'grade'], ...data.rows.map(r => [r.full_name, r.marks ?? '', r.letter ?? ''])])),
      staff() && button('Enrol student', () => enrolStudent(c, t), 'primary')),
    h('div', { class: 'card summary' }, seats({ ...c, enrolled: data.rows.length }), h('p', null, `${data.rows.length} of ${c.capacity} seats taken in ${t}. ${c.credits} credit hours.`)),
    table([
      ['Student', r => staff() ? h('a', { href: `#/student/${r.student_id}` }, r.full_name) : r.full_name],
      ['Marks', r => marksInput(r)],
      ['Grade', r => h('b', { class: 'grade', 'data-grade': r.id }, dash(r.letter))],
      ...(staff() ? [['', r => button('Drop', () => confirmDialog(`Drop ${r.full_name} from ${c.code}?`, 'The first eligible person on the waitlist takes the seat.', 'Drop course', async () => {
        const out = await send(`enrollments/${r.id}`, 'DELETE');
        toast(out.promoted.length ? `Dropped. ${out.promoted.join(', ')} moved off the waitlist.` : 'Dropped.');
        render();
      }), 'small danger')]] : []),
    ], data.rows, `Nobody is enrolled for ${t} yet.`));
    if (data.waiting.length) page.append(h('section', { class: 'card' }, h('h2', null, 'Waitlist'), h('ol', null, data.waiting.map(w => h('li', null, w.full_name, ' ',
      staff() && button('Remove', async () => { try { await send(`waitlist/${w.id}`, 'DELETE'); render(); } catch (e) { toast(e.message, true); } }, 'small'))))));
  },

  async reports(page) {
    const data = await api('reports', { query: { term: reportTerm } });
    page.append(head('Reports', termPicker(data.terms, data.term, t => { reportTerm = t; render(); }, true),
      button('Export course results', () => csv('course-results.csv', [['code', 'course', 'enrolled', 'graded', 'average', 'failed'], ...data.courses.map(c => [c.code, c.name, c.enrolled, c.graded, c.average ?? '', c.failed])])),
      button('Print', () => print())));
    if (!data.courses.length) { page.append(empty('Reports appear once students are enrolled.')); return; }
    const graded = data.distribution.reduce((n, d) => n + d.count, 0);
    page.append(
      h('section', { class: 'card' }, h('h2', null, 'Grade distribution'),
        graded ? towers(data.distribution.map(d => ({ label: d.letter, value: d.count, note: `${d.count} of ${graded} graded results` })), { label: 'Number of results at each grade', spin: false }) : h('p', { class: 'muted' }, 'No marks recorded yet.')),
      h('section', null, h('h2', null, 'Course results'), table([['Code', c => c.code], ['Course', c => c.name], ['Enrolled', c => c.enrolled], ['Graded', c => c.graded], ['Average', c => fixed(c.average)], ['Failed', c => c.failed]], data.courses, 'No results.')),
      h('section', null, h('h2', null, 'Department toppers'), data.toppers.length ? h('div', { class: 'grid' }, data.toppers.map(d => h('article', { class: 'card' }, h('h3', null, d.department),
        h('ol', { class: 'ranking' }, d.students.map(s => h('li', null, h('b', null, s.position), h('a', { href: `#/student/${s.studentId}` }, s.name), h('span', null, s.gpa.toFixed(2)))))))) : h('p', { class: 'muted' }, 'No graded results yet.')),
      h('section', null, h('h2', null, 'Academic standing (all terms)'), table([['Student', s => h('a', { href: `#/student/${s.studentId}` }, s.name)], ['Credits', s => s.credits], ['GPA', s => s.gpa.toFixed(2)], ['Standing', s => h('span', { class: s.gpa < 2 ? 'flag' : '' }, s.standing)]], data.standings, 'No graded students yet.')));
  },

  async people(page) {
    const [departments, faculty] = await Promise.all([api('departments'), api('faculty')]);
    const del = (path, name) => button('Delete', () => confirmDialog(`Delete ${name}?`, 'Records that are still in use cannot be deleted.', 'Delete', async () => { await send(path, 'DELETE'); toast('Deleted.'); render(); }), 'small danger');
    const editDepartment = d => formDialog({ title: d ? 'Edit department' : 'New department', fields: [{ name: 'name', label: 'Department name', value: d?.name }],
      submit: async v => { await send(d ? `departments/${d.id}` : 'departments', d ? 'PUT' : 'POST', v); toast('Saved.'); render(); } });
    const editFaculty = f => {
      if (!departments.rows.length) return toast('Add a department first.', true);
      formDialog({ title: f ? 'Edit faculty member' : 'New faculty member', fields: [
        { name: 'full_name', label: 'Name', value: f?.full_name }, { name: 'email', label: 'Email', type: 'email', value: f?.email },
        { name: 'department_id', label: 'Department', options: departments.rows.map(d => [d.id, d.name]), value: f?.department_id }],
      submit: async v => { await send(f ? `faculty/${f.id}` : 'faculty', f ? 'PUT' : 'POST', { ...v, department_id: Number(v.department_id) }); toast('Saved.'); render(); } });
    };
    page.append(head('Departments and faculty', button('New faculty member', () => editFaculty()), button('New department', () => editDepartment(), 'primary')),
      h('h2', null, 'Departments'),
      table([['Name', d => d.name], ['Courses', d => d.courses], ['Faculty', d => d.faculty], ['', d => h('div', { class: 'row-actions' }, button('Edit', () => editDepartment(d), 'small'), del(`departments/${d.id}`, d.name))]], departments.rows, 'No departments yet.'),
      h('h2', null, 'Faculty'),
      table([['Name', f => f.full_name], ['Email', f => f.email], ['Department', f => f.department], ['', f => h('div', { class: 'row-actions' }, button('Edit', () => editFaculty(f), 'small'), del(`faculty/${f.id}`, f.full_name))]], faculty.rows, 'No faculty yet.'));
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
      submit: async v => { await send('accounts', 'POST', { ...v, faculty_id: Number(v.faculty_id) || null, student_id: Number(v.student_id) || null }); toast('Account created.'); render(); } });
      const role = form.elements.role;
      const show = () => {
        form.querySelector('[data-field=faculty_id]').hidden = role.value !== 'instructor';
        form.querySelector('[data-field=student_id]').hidden = role.value !== 'student';
      };
      role.addEventListener('change', show);
      show();
    };
    page.append(head('Accounts', button('New account', create, 'primary')),
      table([['Name', a => a.name], ['Email', a => a.email], ['Role', a => a.role === 'instructor' ? 'teacher' : a.role], ['State', a => a.active ? 'Active' : 'Switched off'],
        ['', a => a.id === user.id ? 'You' : h('div', { class: 'row-actions' },
          button('Reset password', () => formDialog({ title: `New password for ${a.name}`, fields: [{ name: 'password', label: 'Password', type: 'password', minLength: 10, autocomplete: 'new-password' }], submit: async v => { await send(`accounts/${a.id}`, 'PUT', v); toast('Password changed.'); } }), 'small'),
          button(a.active ? 'Switch off' : 'Switch on', async () => { try { await send(`accounts/${a.id}`, 'PUT', { active: !a.active }); render(); } catch (e) { toast(e.message, true); } }, 'small'))]], rows, 'No accounts.'));
  },

  async activity(page) {
    const { rows } = await api('audit');
    page.append(head('Activity', button('Export CSV', () => csv('activity.csv', [['time', 'who', 'what'], ...rows.map(r => [r.at, r.actor, r.action])]))),
      table([['When', r => date(r.at)], ['Who', r => r.actor], ['What happened', r => r.action]], rows, 'Nothing has happened yet.'));
  },

  async settings(page) {
    page.append(head('Settings'), h('section', { class: 'card' }, h('h2', null, user.name), h('p', { class: 'muted' }, `${user.email}, ${user.role === 'instructor' ? 'teacher' : user.role}`),
      h('div', { class: 'actions' }, button('Change password', () => formDialog({ title: 'Change password', fields: [
        { name: 'current', label: 'Current password', type: 'password', autocomplete: 'current-password' },
        { name: 'next', label: 'New password', type: 'password', minLength: 10, autocomplete: 'new-password' }],
      submit: async v => { await send('password', 'POST', v); toast('Password changed. Other sessions were signed out.'); } })), button('Sign out', signOut))));
  },
};

function record(page, data, editable) {
  const s = data.student;
  page.append(head(s.full_name, button('Print transcript', () => print())),
    h('dl', { class: 'stats' }, [['GPA', data.gpa === null ? '-' : count(data.gpa, 2)], ['Graded credits', count(data.credits)], ['Standing', data.standing], ['Email', s.email]]
      .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', { class: typeof v === 'string' ? 'small' : '' }, v)))));
  if (!data.terms.length) page.append(empty(editable ? 'No enrolments yet. Open a course and enrol this student.' : 'You are not enrolled in any course yet.',
    editable && h('a', { class: 'btn primary', href: '#/courses' }, 'Go to courses')));
  for (const t of data.terms) page.append(h('section', null, h('h2', null, t.term, h('span', { class: 'muted' }, t.gpa === null ? '' : ` term GPA ${t.gpa.toFixed(2)}`),
    h('span', { class: 'muted' }, ` ${t.courses.reduce((n, c) => n + c.credits, 0)} of ${MAX_CREDITS} credit hours`)),
  table([['Code', c => c.code], ['Course', c => c.course_name], ['Credits', c => c.credits], ['Marks', c => dash(c.marks)], ['Grade', c => h('b', { class: 'grade' }, dash(c.letter))]], t.courses, '')));
  if (data.waiting.length) page.append(h('section', { class: 'card' }, h('h2', null, 'Waitlist'), h('ul', null, data.waiting.map(w => h('li', null, `${w.code} ${w.course_name}, ${w.term}`)))));
}

function marksInput(row) {
  let saved = row.marks ?? '';
  const input = h('input', { type: 'number', min: 0, max: 100, step: 'any', value: saved, placeholder: '-', 'aria-label': `Marks for ${row.full_name}`, class: 'marks',
    onkeydown: e => { if (e.key === 'Enter') input.blur(); },
    onchange: async () => {
      try {
        const out = await send(`enrollments/${row.id}/marks`, 'PUT', { marks: input.value === '' ? null : Number(input.value) });
        saved = out.marks ?? '';
        input.value = saved;
        row.marks = out.marks; row.letter = out.letter;
        const cell = document.querySelector(`[data-grade="${row.id}"]`);
        cell.textContent = out.letter ?? '-';
        cell.classList.remove('flash'); void cell.offsetWidth; cell.classList.add('flash');
        toast(`Saved marks for ${row.full_name}.`);
      } catch (e) { toast(e.message, true); input.value = saved; }
    } });
  return input;
}

const lookups = async () => {
  const [departments, faculty] = await Promise.all([api('departments'), api('faculty')]);
  return { departments: departments.rows, faculty: faculty.rows };
};

function editStudent(s) {
  formDialog({ title: s ? 'Edit student' : 'New student', fields: [
    { name: 'full_name', label: 'Name', value: s?.full_name }, { name: 'email', label: 'Email', type: 'email', value: s?.email },
    { name: 'age', label: 'Age', type: 'number', min: 16, max: 120, value: s?.age }],
  submit: async v => { await send(s ? `students/${s.id}` : 'students', s ? 'PUT' : 'POST', { ...v, age: Number(v.age) }); toast('Saved.'); render(); } });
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
    render();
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
    toast('Saved.'); render();
  } });
}

async function enrolStudent(course, t) {
  const { rows } = await api('students');
  if (!rows.length) return toast('Add a student first.', true);
  formDialog({ title: `Enrol in ${course.code}`, note: `${t}, ${course.credits} credit hours`, action: 'Enrol', fields: [
    { name: 'studentId', label: 'Student', options: rows.map(s => [s.id, `${s.full_name} (${s.email})`]) },
    { name: 'waitlist', label: 'If the course is full', options: [['yes', 'Put them on the waitlist'], ['no', 'Refuse']] }],
  submit: async v => {
    const out = await send('enrollments', 'POST', { studentId: Number(v.studentId), courseId: course.id, term: t, waitlist: v.waitlist === 'yes' });
    term = t;
    toast(out.waitlisted ? 'Course is full. Added to the waitlist.' : 'Enrolled.');
    render();
  } });
}

// Ctrl or Cmd K: jump to any screen, course or student.
async function palette() {
  if (document.querySelector('dialog')) return;
  const items = NAV[user.role].map(([k, label]) => [label, `#/${k}`, 'Screen']);
  try {
    if (user.role !== 'student') items.push(...(await api('courses')).rows.map(c => [`${c.code} ${c.name}`, `#/course/${c.id}`, 'Course']));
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

async function signOut() {
  try { await send('logout', 'POST'); } catch { /* the session may already be gone */ }
  user = null; term = ''; reportTerm = '';
  location.hash = '#/';
  await refresh();
}

function shell(current) {
  const nav = h('nav', { 'aria-label': 'Sections' }, NAV[user.role].map(([k, label], i) =>
    h('a', { href: `#/${k}`, 'aria-current': current === k ? 'page' : null }, h('b', { 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')), label)));
  const page = h('main', { id: 'main', class: 'page', tabIndex: -1 });
  root.replaceChildren(h('div', { class: 'app' },
    h('aside', null, brand(), nav, button('Search  Ctrl K', palette, 'search-btn'), h('p', null, user.name, h('button', { type: 'button', class: 'link', onclick: signOut }, 'Sign out'))),
    page));
  nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  return page;
}

let generation = 0;
async function render() {
  const [, name = '', arg] = location.hash.split('/');
  const run = ++generation;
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
    if (e.status === 401) { user = null; toast('Your session ended. Sign in again.', true); return refresh(); }
    body.replaceChildren(empty(e.message, button('Try again', render)));
  }
  if (run !== generation) return;
  holder.replaceWith(body);
  reveal(body);
}

function entered(data) {
  user = data.user;
  status.needsSetup = false;
  location.hash = `#/${NAV[user.role][0][0]}`;
  render();
}

async function refresh() {
  try { status = await api('status'); } catch { status = { available: false, user: null }; }
  user = status.user;
  await render();
}

addEventListener('hashchange', () => { document.querySelectorAll('dialog').forEach(d => d.close()); render(); scrollTo(0, 0); });
addEventListener('keydown', e => { if (user && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette(); } });
refresh();
