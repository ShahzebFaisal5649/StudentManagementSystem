// Timetable, student registration and requests, and the student record with issued transcripts.
import { h, api, toast, formDialog, confirmDialog, csv, count, head, button, empty, table, tag, section, select, day, when, attempt } from './ui.js';
import { ctx, staff } from './context.js';
import { rateCell } from './course.js';
import { DAYS, MAX_CREDITS, MIN_ATTENDANCE, clock } from './rules.js';

const send = (path, method, body) => api(path, { method, body });
const view = { timetableTerm: '', room: '', registerTerm: '' };
export const reset = () => Object.assign(view, { timetableTerm: '', room: '', registerTerm: '' });

export async function timetable(page) {
  const data = await api('timetable', { query: { term: view.timetableTerm } });
  const rooms = [...new Set(data.rows.map(r => r.room))].sort();
  const rows = data.rows.filter(r => !view.room || r.room === view.room);
  page.append(head('Timetable', ctx.user.role === 'student' ? 'Your classes' : ctx.user.role === 'instructor' ? 'The classes you teach' : 'Every class this term',
    select('Term', data.terms.map(t => [t, t]), data.term, v => { view.timetableTerm = v; ctx.render(); }),
    rooms.length > 1 && select('Room', [['', 'All rooms'], ...rooms.map(r => [r, r])], rooms.includes(view.room) ? view.room : '', v => { view.room = v; ctx.render(); }),
    rows.length ? button('Export CSV', () => csv(`timetable-${data.term}.csv`, [['day', 'start', 'end', 'course', 'name', 'room', 'teacher'],
      ...rows.map(r => [DAYS[r.day - 1], clock(r.start_min), clock(r.end_min), r.code, r.course_name, r.room, r.teacher ?? ''])])) : null,
    rows.length ? button('Print', () => print()) : null));
  if (!rows.length) { page.append(empty(`No classes are timetabled for ${data.term}.`)); return; }
  const first = Math.floor(Math.min(...rows.map(r => r.start_min)) / 60) * 60;
  const last = Math.ceil(Math.max(...rows.map(r => r.end_min)) / 60) * 60;
  const days = DAYS.slice(0, Math.max(5, ...rows.map(r => r.day)));
  const open = r => ctx.user.role === 'student' ? null : `#/course/${r.course_id}`;
  page.append(h('div', { class: 'week', style: { '--hours': (last - first) / 60 } },
    h('div', { class: 'hours', 'aria-hidden': 'true' }, h('h3', null, ' '), h('div', null, Array.from({ length: (last - first) / 60 }, (_, i) => h('span', null, clock(first + i * 60))))),
    days.map((name, d) => {
      const list = rows.filter(r => r.day === d + 1);
      // Classes that overlap in different rooms sit side by side.
      const lanes = [];
      const placed = list.map(r => {
        let lane = lanes.findIndex(end => end <= r.start_min);
        if (lane < 0) lane = lanes.push(0) - 1;
        lanes[lane] = r.end_min;
        return [r, lane];
      });
      return h('section', { class: list.length ? '' : 'free' }, h('h3', null, name), h('div', null, placed.map(([r, lane]) => {
        const props = { class: 'class', style: { top: `${(r.start_min - first) / (last - first) * 100}%`, height: `${(r.end_min - r.start_min) / (last - first) * 100}%`, left: `${lane / lanes.length * 100}%`, width: `${100 / lanes.length}%` }, title: `${r.code} ${r.course_name}, ${r.room}` };
        const inside = [h('b', null, r.code), h('span', null, `${clock(r.start_min)} to ${clock(r.end_min)}`), h('span', null, r.room)];
        return open(r) ? h('a', { ...props, href: open(r) }, inside) : h('div', props, inside);
      })));
    })));
}

export async function register(page) {
  const data = await api('catalogue', { query: { term: view.registerTerm } });
  page.append(head('Register for courses', `${data.credits} of ${MAX_CREDITS} credit hours taken in ${data.term}`,
    select('Term', data.terms.map(t => [t, t]), data.term, v => { view.registerTerm = v; ctx.render(); })));
  if (!data.rows.length) { page.append(empty('No courses are offered yet.')); return; }
  const ask = (c, kind) => formDialog({ title: `${kind === 'drop' ? 'Ask to drop' : 'Ask to join'} ${c.code}`, note: 'The registrar answers your request. You will see the answer here and in your notices.', action: 'Send request',
    fields: [{ name: 'note', label: 'Message to the registrar (optional)', type: 'textarea', required: false }],
    submit: async v => { await send('requests', 'POST', { courseId: c.id, term: data.term, kind, note: v.note }); toast('Request sent.'); ctx.render(); } });
  page.append(h('div', { class: 'catalogue' }, data.rows.map(c => {
    const why = c.state ? '' : c.missing.length ? `Pass ${c.missing.join(' and ')} first` : c.clash ? `Same time as ${c.clash}`
      : data.credits + c.credits > MAX_CREDITS ? `Over the ${MAX_CREDITS} credit hour limit` : '';
    const full = c.enrolled >= c.capacity;
    return h('article', { class: c.state === 'enrolled' ? 'mine' : '' },
      h('header', null, h('b', null, c.code), h('span', null, `${c.credits} credit hours`)),
      h('h2', null, c.name),
      h('p', { class: 'muted' }, `${c.department}${c.teacher ? `, ${c.teacher}` : ''}`),
      h('p', null, c.meetings.length ? c.meetings.map(m => `${DAYS[m.day - 1].slice(0, 3)} ${clock(m.start_min)} ${m.room}`).join('; ') : 'No class times yet'),
      c.requires.length ? h('p', { class: 'muted' }, `Requires ${c.requires.join(', ')}`) : null,
      h('p', null, `${c.enrolled} of ${c.capacity} seats taken`),
      h('footer', null,
        c.pending ? tag(`Request to ${c.pending} is waiting`, 'wait')
          : c.state === 'enrolled' ? [tag('Enrolled', 'good'), !c.marked && button('Ask to drop', () => ask(c, 'drop'), 'small')]
            : c.state === 'waiting' ? tag('On the waitlist', 'wait')
            : c.passed ? tag('Passed', 'good')
              : why ? tag(why, 'bad')
                : button(full ? 'Ask to join the waitlist' : 'Ask to join', () => ask(c, 'enrol'), 'small primary')));
  })));
}

const STATUS = { pending: ['Waiting', 'wait'], approved: ['Approved', 'good'], declined: ['Declined', 'bad'], withdrawn: ['Withdrawn', ''] };

export async function requests(page) {
  const { rows } = await api('requests');
  const mine = ctx.user.role === 'student';
  page.append(head('Requests', mine ? 'What you have asked the registrar for' : 'Students asking to join or drop courses',
    mine && h('a', { class: 'btn primary', href: '#/register' }, 'Register for courses')));
  const decide = (r, approve) => formDialog({
    title: `${approve ? 'Approve' : 'Decline'}: ${r.full_name}, ${r.kind} ${r.code}`, note: `${r.term}${r.note ? `. "${r.note}"` : ''}`, action: approve ? 'Approve' : 'Decline',
    fields: [
      ...(approve && r.kind === 'enrol' ? [{ name: 'waitlist', label: 'If the course is full', options: [['yes', 'Put them on the waitlist'], ['no', 'Do not approve']] }] : []),
      { name: 'reply', label: approve ? 'Note to the student (optional)' : 'Reason for the student', type: 'textarea', required: !approve }],
    submit: async v => {
      const out = await send(`requests/${r.id}/decide`, 'POST', { approve, reply: v.reply, waitlist: v.waitlist === 'yes' });
      toast(!approve ? 'Declined.' : out.waitlisted ? 'Approved. The course is full, so the student is on the waitlist.' : 'Approved.');
      ctx.render();
    },
  });
  page.append(table([
    ...(mine ? [] : [['Student', r => h('a', { href: `#/student/${r.student_id}` }, r.full_name)]]),
    ['Course', r => `${r.code} ${r.course_name}`], ['Term', r => r.term], ['Asks to', r => r.kind === 'drop' ? 'Drop' : 'Join'],
    ['Message', r => r.note || '-'], ['State', r => tag(...STATUS[r.status])], ['Answer', r => r.reply || '-'],
    ['', r => r.status !== 'pending' ? h('span', { class: 'muted' }, r.decided_at ? when(r.decided_at) : '')
      : mine ? button('Withdraw', () => attempt(async () => { await send(`requests/${r.id}`, 'DELETE'); ctx.render(); }), 'small')
        : h('div', { class: 'row-actions' }, button('Approve', () => decide(r, true), 'small primary'), button('Decline', () => decide(r, false), 'small danger'))],
  ], rows, mine ? 'You have not sent any request.' : 'No requests yet. Students send them from their Register screen.'));
}

export async function record(page, data) {
  const s = data.student;
  const own = ctx.user.role === 'student';
  const { rows: issued } = await api('transcripts', { query: own ? {} : { studentId: s.id } });
  const link = code => `${location.origin}/#/verify/${code}`;
  const current = issued.find(x => !x.revoked_at);
  page.append(h('p', { class: 'print-only print-title' }, 'Registrar: academic transcript'), head(s.full_name, own ? 'Your academic record' : s.email,
    button('Print transcript', () => print()),
    data.terms.length ? button('Issue verifiable transcript', () => attempt(async () => {
      const { code } = await send('transcripts', 'POST', own ? {} : { studentId: s.id });
      toast(`Transcript issued with code ${code}.`);
      ctx.render();
    }), 'primary') : null),
  h('dl', { class: 'stats' }, [['GPA', data.gpa === null ? '-' : count(data.gpa, 2)], ['Graded credits', count(data.credits)], ['Standing', data.standing], ['Email', s.email]]
    .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', { class: typeof v === 'string' ? 'small' : '' }, v)))));
  if (!data.terms.length) page.append(empty(own ? 'You are not enrolled in any course yet.' : 'No enrolments yet. Open a course and enrol this student.',
    h('a', { class: 'btn primary', href: own ? '#/register' : '#/courses' }, own ? 'Register for courses' : 'Go to courses')));
  for (const t of data.terms) page.append(section(null,
    h('h2', null, t.term, h('span', { class: 'muted' }, ` ${t.gpa === null ? '' : `term GPA ${t.gpa.toFixed(2)}, `}${t.courses.reduce((n, c) => n + c.credits, 0)} of ${MAX_CREDITS} credit hours`)),
    table([['Code', c => c.code], ['Course', c => c.course_name], ['Credits', c => c.credits], ['Marks', c => c.marks ?? '-'], ['Grade', c => h('b', { class: 'grade' }, c.letter ?? '-')]], t.courses, '')));
  if (data.waiting.length) page.append(section('Waitlist', h('ul', { class: 'plain-list' }, data.waiting.map(w => h('li', null, h('span', null, `${w.code} ${w.course_name}, ${w.term}`))))));
  if (data.attendance.length) page.append(h('section', { class: 'screen-only' }, h('h2', null, 'Attendance'),
    h('p', { class: 'muted' }, `The minimum is ${MIN_ATTENDANCE}%. Late counts as attended and excused classes are not counted.`),
    table([['Course', a => a.code], ['Term', a => a.term], ['Classes', a => a.sessions], ['Absent', a => a.absent], ['Rate', a => rateCell(a.rate)]], data.attendance, '')));
  if (issued.length) page.append(h('section', { class: 'screen-only' }, h('h2', null, 'Issued transcripts'),
    table([['Code', x => h('a', { href: `#/verify/${x.code}` }, x.code)], ['Issued', x => day(x.issued_at)], ['By', x => x.issued_by], ['State', x => x.revoked_at ? tag('Withdrawn', 'bad') : tag('Valid', 'good')],
      ['', x => x.revoked_at ? '' : h('div', { class: 'row-actions' }, button('Copy link', () => attempt(async () => { await navigator.clipboard.writeText(link(x.code)); toast('Link copied.'); }), 'small'),
        staff() && button('Withdraw', () => confirmDialog(`Withdraw transcript ${x.code}?`, 'Anyone checking the code will be told it was withdrawn.', 'Withdraw', async () => { await send(`transcripts/${x.id}`, 'DELETE'); ctx.render(); }), 'small danger'))]], issued, '')));
  if (current) page.append(h('p', { class: 'print-only' }, `Latest verification code ${current.code}, issued ${day(current.issued_at)}. Check it at ${link(current.code)}. The checked copy shows the record as it was on that date.`));
}
