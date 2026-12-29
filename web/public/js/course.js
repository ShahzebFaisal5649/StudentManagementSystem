// One course: roster and marks, the lecture room, the attendance register, and class times and prerequisites.
import { h, api, toast, formDialog, confirmDialog, csv, head, button, empty, table, tag, section, select, day, attempt } from './ui.js';
import { ctx, staff } from './context.js';
import { hall } from './hall.js';
import { ATTENDANCE, DAYS, MIN_ATTENDANCE, TERM, attendanceRate, clock, currentTerm, termOrder } from './rules.js';

const send = (path, method, body) => api(path, { method, body });
let tab = 'roster';

export const nextTerms = terms => {
  const year = new Date().getFullYear();
  return [...new Set([...terms, ...[year, year + 1].flatMap(y => [`Spring-${y}`, `Summer-${y}`, `Fall-${y}`])])].sort((a, b) => termOrder(a) - termOrder(b));
};

export async function course(page, cid, state) {
  const all = await api('courses', { query: { term: state.term } });
  const c = all.rows.find(r => r.id === cid);
  if (!c) { page.append(empty('That course is not available to you.', h('a', { class: 'btn', href: '#/courses' }, 'All courses'))); return; }
  const t = TERM.test(state.term) ? state.term : all.term || currentTerm();
  const [data, sheet] = await Promise.all([api(`courses/${cid}/roster`, { query: { term: t } }), api(`courses/${cid}/attendance`, { query: { term: t } })]);
  const rate = new Map(sheet.students.map(s => [s.id, s.rate]));

  const panel = h('div', { class: 'panel', role: 'tabpanel' });
  const panels = {
    roster: () => roster(c, t, data, rate),
    room: () => [hall({
      code: c.code, title: c.name, capacity: c.capacity,
      taken: data.rows.map(r => {
        const a = rate.get(r.student_id);
        return {
          label: `${r.full_name}${a === null || a === undefined ? '' : `, attendance ${a}%`}${r.marks === null ? '' : `, grade ${r.letter}`}`,
          flag: a !== null && a !== undefined && a < MIN_ATTENDANCE,
          onclick: staff() ? () => { location.hash = `#/student/${r.student_id}`; } : undefined,
        };
      }),
    }), h('p', { class: 'muted' }, 'Desks are filled in register order. This view is not a seating assignment.')],
    attendance: () => attendance(c, t, sheet),
    schedule: () => schedule(c, t, data),
  };
  const names = [['roster', 'Roster and marks'], ['room', 'Lecture room'], ['attendance', 'Attendance'], ['schedule', 'Times and rules']];
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, names.map(([key, label]) => h('button', {
    type: 'button', role: 'tab', id: `tab-${key}`,
    onclick: () => show(key),
  }, label)));
  const show = key => {
    tab = key;
    for (const b of tabs.children) b.setAttribute('aria-selected', b.id === `tab-${key}`);
    panel.replaceChildren(h('div', { class: 'enter' }, panels[key]()));
  };

  const times = data.meetings.map(m => `${DAYS[m.day - 1].slice(0, 3)} ${clock(m.start_min)}, ${m.room}`).join('; ');
  page.append(head(`${c.code} ${c.name}`,
    `${data.rows.length} of ${c.capacity} seats in ${t}, ${c.credits} credit hours${c.teacher ? `, taught by ${c.teacher}` : ''}${times ? `. ${times}` : ''}`,
    select('Term', nextTerms(all.terms).map(x => [x, x]), t, v => { state.term = v; ctx.render(); }),
    staff() && button('Enrol student', () => enrolStudent(c, t, state), 'primary')),
  tabs, panel);
  show(panels[tab] ? tab : 'roster');
}

function marksInput(row) {
  let saved = row.marks ?? '';
  const input = h('input', { type: 'number', min: 0, max: 100, step: 'any', value: saved, placeholder: '-', 'aria-label': `Marks for ${row.full_name}`, class: 'marks',
    onkeydown: e => { if (e.key === 'Enter') input.blur(); },
    onchange: async () => {
      // A number field reports unreadable text as empty, which would otherwise clear the saved mark.
      if (input.validity.badInput) { toast('Marks must be a number from 0 to 100.', true); input.value = saved; return; }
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

function roster(c, t, data, rate) {
  return [
    h('div', { class: 'actions bar-actions' }, button('Export CSV', () => csv(`${c.code}-${t}.csv`,
      [['student', 'marks', 'grade', 'attendance'], ...data.rows.map(r => [r.full_name, r.marks ?? '', r.letter ?? '', rate.get(r.student_id) ?? ''])]))),
    table([
      ['Student', r => staff() ? h('a', { href: `#/student/${r.student_id}` }, r.full_name) : r.full_name],
      ['Attendance', r => rateCell(rate.get(r.student_id))],
      ['Marks', r => marksInput(r)],
      ['Grade', r => h('b', { class: 'grade', 'data-grade': r.id }, r.letter ?? '-')],
      ...(staff() ? [['', r => button('Drop', () => confirmDialog(`Drop ${r.full_name} from ${c.code}?`, 'The first eligible person on the waitlist takes the seat.', 'Drop course', async () => {
        const out = await send(`enrollments/${r.id}`, 'DELETE');
        toast(out.promoted.length ? `Dropped. ${out.promoted.join(', ')} moved off the waitlist.` : 'Dropped.');
        ctx.render();
      }), 'small danger')]] : []),
    ], data.rows, `Nobody is enrolled for ${t} yet.`),
    data.waiting.length ? section('Waitlist', h('ol', { class: 'plain-list' }, data.waiting.map(w => h('li', null, h('span', null, w.full_name),
      staff() && button('Remove', () => attempt(async () => { await send(`waitlist/${w.id}`, 'DELETE'); ctx.render(); }), 'small'))))) : null,
  ];
}

export const rateCell = rate => rate === null || rate === undefined ? '-' : tag(`${rate}%`, rate < MIN_ATTENDANCE ? 'bad' : 'good');

function attendance(c, t, sheet) {
  if (!sheet.students.length) return empty(`Nobody is enrolled for ${t}, so there is no register to take.`);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const date = h('input', { type: 'date', value: today, max: today, 'aria-label': 'Class date' });
  const form = h('div');
  const take = () => {
    const session = sheet.sessions.find(s => String(s.held_on).slice(0, 10) === date.value);
    const marks = new Map(sheet.students.map(s => [s.id, session ? session.marks[s.id] : 'present']));
    const rows = sheet.students.map(s => h('li', null, h('span', null, s.full_name),
      h('div', { class: 'choice', role: 'radiogroup', 'aria-label': `Attendance for ${s.full_name}` }, ATTENDANCE.map(status => h('label', { class: status },
        h('input', { type: 'radio', name: `a${s.id}`, value: status, checked: marks.get(s.id) === status, onchange: () => marks.set(s.id, status) }),
        h('span', null, status[0].toUpperCase() + status.slice(1)))))));
    form.replaceChildren(h('div', { class: 'sheet register' },
      h('p', { class: 'muted' }, session ? `Register already taken for ${day(date.value)}. Saving replaces it.` : `New register for ${day(date.value)}. Everyone starts as present.`),
      h('ul', null, rows),
      h('div', { class: 'actions' }, button('Save register', () => attempt(async () => {
        if (!date.value) throw new Error('Choose the class date.');
        await send(`courses/${c.id}/attendance`, 'POST', { term: t, date: date.value, marks: Object.fromEntries([...marks].filter(([, v]) => v)) });
        toast(`Register saved for ${day(date.value)}.`);
        ctx.render();
      }), 'primary'))));
  };
  date.addEventListener('change', () => { if (date.value) take(); });
  take();
  return [
    h('div', { class: 'actions bar-actions' }, h('label', { class: 'inline' }, 'Class date ', date),
      button('Export CSV', () => csv(`${c.code}-${t}-attendance.csv`, [
        ['student', 'sessions', 'absent', 'rate', ...[...sheet.sessions].reverse().map(s => String(s.held_on).slice(0, 10))],
        ...sheet.students.map(s => [s.full_name, s.sessions, s.absent, s.rate ?? '', ...[...sheet.sessions].reverse().map(x => x.marks[s.id] ?? '')])]))),
    form,
    section('Attendance so far', table([['Student', s => s.full_name], ['Classes', s => s.sessions], ['Absent', s => s.absent], ['Rate', s => rateCell(s.rate)]], sheet.students, '')),
    section('Registers taken', table([
      ['Date', s => day(s.held_on)],
      ['Attended', s => { const r = attendanceRate(Object.values(s.marks)); return r === null ? '-' : `${r}%`; }],
      ['', s => button('Delete', () => confirmDialog(`Delete the register of ${day(s.held_on)}?`, 'The attendance recorded for that day is removed.', 'Delete register',
        async () => { await send(`attendance/${s.id}`, 'DELETE'); toast('Register deleted.'); ctx.render(); }), 'small danger')],
    ], sheet.sessions, 'No register has been taken yet.')),
  ];
}

function schedule(c, t, data) {
  const addTime = () => attempt(async () => {
    const { rows: rooms } = await api('rooms');
    if (!rooms.length) return toast('Add a room first, under Departments, faculty and rooms.', true);
    formDialog({ title: `Class time for ${c.code}`, note: t, action: 'Add time', fields: [
      { name: 'day', label: 'Day', options: DAYS.map((d, i) => [i + 1, d]) },
      { name: 'start', label: 'Starts', type: 'time', value: '09:00' }, { name: 'end', label: 'Ends', type: 'time', value: '10:30' },
      { name: 'roomId', label: 'Room', options: rooms.map(r => [r.id, `${r.name} (${r.capacity} seats)`]) }],
    submit: async v => { await send('meetings', 'POST', { ...v, courseId: c.id, term: t, day: Number(v.day), roomId: Number(v.roomId) }); toast('Class time added.'); ctx.render(); } });
  });
  const addPrerequisite = () => attempt(async () => {
    const { rows } = await api('courses');
    const options = rows.filter(r => r.id !== c.id && !data.prerequisites.some(p => p.id === r.id)).map(r => [r.id, `${r.code} ${r.name}`]);
    if (!options.length) return toast('There is no other course to require.', true);
    formDialog({ title: `Prerequisite for ${c.code}`, note: 'Students must have passed it in an earlier term.', action: 'Add', fields: [{ name: 'requiresId', label: 'Course', options }],
      submit: async v => { await send(`courses/${c.id}/prerequisites`, 'POST', { requiresId: Number(v.requiresId) }); toast('Prerequisite added.'); ctx.render(); } });
  });
  return [
    section(`Class times in ${t}`, staff() && h('div', { class: 'actions bar-actions' }, button('Add class time', addTime, 'primary')),
      table([['Day', m => DAYS[m.day - 1]], ['Time', m => `${clock(m.start_min)} to ${clock(m.end_min)}`], ['Room', m => m.room],
        ...(staff() ? [['', m => button('Remove', () => confirmDialog('Remove this class time?', `${DAYS[m.day - 1]} ${clock(m.start_min)} in ${m.room}`, 'Remove',
          async () => { await send(`meetings/${m.id}`, 'DELETE'); ctx.render(); }), 'small danger')]] : [])], data.meetings, 'No class times set for this term.')),
    section('Prerequisites', staff() && h('div', { class: 'actions bar-actions' }, button('Add prerequisite', addPrerequisite)),
      data.prerequisites.length ? h('ul', { class: 'plain-list' }, data.prerequisites.map(p => h('li', null, h('span', null, `${p.code} ${p.name}`),
        staff() && button('Remove', () => attempt(async () => { await send(`courses/${c.id}/prerequisites/${p.id}`, 'DELETE'); ctx.render(); }), 'small'))))
        : h('p', { class: 'muted' }, 'Anyone may enrol.')),
  ];
}

async function enrolStudent(c, t, state) {
  const { rows } = await api('students');
  if (!rows.length) return toast('Add a student first.', true);
  formDialog({ title: `Enrol in ${c.code}`, note: `${t}, ${c.credits} credit hours`, action: 'Enrol', fields: [
    { name: 'studentId', label: 'Student', options: rows.map(s => [s.id, `${s.full_name} (${s.email})`]) },
    { name: 'waitlist', label: 'If the course is full', options: [['yes', 'Put them on the waitlist'], ['no', 'Refuse']] },
    { name: 'override', label: 'Prerequisites', options: [['no', 'Require them'], ['yes', 'Waive for this enrolment']] }],
  submit: async v => {
    const out = await send('enrollments', 'POST', { studentId: Number(v.studentId), courseId: c.id, term: t, waitlist: v.waitlist === 'yes', override: v.override === 'yes' });
    state.term = t;
    toast(out.waitlisted ? 'Course is full. Added to the waitlist.' : 'Enrolled.');
    ctx.render();
  } });
}
