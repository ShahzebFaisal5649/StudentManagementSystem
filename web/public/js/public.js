// Screens for people who are not signed in: the front page, sign-in, first-time setup,
// the GPA calculator and the transcript check.
import { h, api, reduced, day } from './ui.js';
import { gpa, gradeFor, standing, GRADES, MAX_CREDITS, MIN_ATTENDANCE } from './rules.js';
import { desk } from './desk.js';
import { hall } from './hall.js';

export const brand = () => h('a', { class: 'brand', href: '#/' }, h('img', { src: '/favicon.svg', alt: '', width: 30, height: 30 }), 'Registrar');

const jump = (label, target) => h('a', {
  href: `#${target}`, onclick: e => { e.preventDefault(); document.getElementById(target)?.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth' }); },
}, label);

function calculator() {
  const out = h('output', { class: 'big' }, '-.--');
  const note = h('p', { class: 'muted' }, 'Add marks to see the result.');
  const body = h('tbody');
  const update = () => {
    const rows = [...body.rows].map(r => ({ credits: Number(r.querySelector('select').value), marks: r.querySelector('input').value }))
      .filter(r => r.marks !== '' && r.marks >= 0 && r.marks <= 100);
    [...body.rows].forEach(r => {
      const m = r.querySelector('input').value;
      r.querySelector('.letter').textContent = m !== '' && m >= 0 && m <= 100 ? gradeFor(m).letter : '';
    });
    const result = gpa(rows);
    out.textContent = result ? result.gpa.toFixed(2) : '-.--';
    const credits = [...body.rows].reduce((n, r) => n + Number(r.querySelector('select').value), 0);
    note.textContent = (result ? `${standing(result.gpa)}. ${result.credits} graded credit hours.` : 'Add marks to see the result.')
      + (credits > MAX_CREDITS ? ` ${credits} credit hours is over the ${MAX_CREDITS} hour term limit.` : '');
  };
  const add = (credits = 3) => {
    const n = body.rows.length + 1;
    const select = h('select', { 'aria-label': `Credit hours, course ${n}`, onchange: update }, [1, 2, 3, 4, 5, 6].map(v => h('option', { value: v }, v)));
    select.value = credits;
    body.append(h('tr', null, h('td', null, `Course ${n}`), h('td', null, select),
      h('td', null, h('input', { type: 'number', min: 0, max: 100, step: 'any', inputMode: 'decimal', 'aria-label': `Marks, course ${n}`, placeholder: '0 to 100', oninput: update })),
      h('td', { class: 'letter' })));
  };
  [3, 3, 4].forEach(add);
  return h('section', { class: 'band calc reveal', id: 'calculator' },
    h('div', null, h('h2', null, 'Term GPA calculator'), h('p', null, 'Works without an account. Nothing you type here leaves your browser.'),
      h('table', null, h('thead', null, h('tr', null, h('th'), h('th', null, 'Credits'), h('th', null, 'Marks'), h('th', null, 'Grade'))), body),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (body.rows.length < 10) add(); update(); } }, 'Add a course')),
    h('div', { class: 'result' }, h('span', null, 'Grade point average'), out, note,
      h('dl', null, GRADES.map(([min, letter, points]) => [h('dt', null, letter), h('dd', null, `${min}+ = ${points.toFixed(2)}`)]))));
}

const codeForm = () => {
  const input = h('input', { name: 'code', placeholder: 'XXXXX-XXXXX', maxLength: 20, required: true, 'aria-label': 'Transcript code', autocomplete: 'off', spellcheck: false });
  return h('form', { class: 'code-form', onsubmit: e => { e.preventDefault(); location.hash = `#/verify/${encodeURIComponent(input.value.trim())}`; } },
    input, h('button', { class: 'btn primary', type: 'submit' }, 'Check transcript'));
};

export function landing(root, status) {
  const enter = () => !status.available ? null
    : status.needsSetup ? h('a', { class: 'btn primary', href: '#/setup' }, 'Set up this register')
      : h('a', { class: 'btn primary', href: '#/login' }, 'Sign in');
  // The room below is an illustration of the seat view, not anyone's records.
  const room = hall({ code: 'CS 101', title: 'Introduction to Programming', capacity: 24,
    taken: Array.from({ length: 19 }, (_, i) => ({ label: i % 9 === 4 ? `taken, attendance below ${MIN_ATTENDANCE}%` : 'taken', flag: i % 9 === 4 })) });
  root.replaceChildren(
    h('header', { class: 'top' }, brand(), h('nav', { 'aria-label': 'Page' },
      jump('The register', 'features'), jump('GPA calculator', 'calculator'), jump('Check a transcript', 'check'), enter())),
    h('main', { id: 'main', class: 'landing', tabIndex: -1 },
      h('section', { class: 'hero' },
        h('div', null, h('h1', null, 'Every seat, every mark, one register.'),
          h('p', null, 'Enrolment with seat, credit, prerequisite and timetable checks. Class attendance, marks and credit weighted GPA. Transcripts anyone can verify.'),
          !status.available && h('p', { class: 'notice' }, 'Accounts are unavailable right now. The GPA calculator still works.'),
          h('div', { class: 'actions' }, enter(), h('a', { class: 'btn', href: '#/verify' }, 'Verify a transcript'))),
        desk()),
      h('section', { class: 'band seatview reveal' },
        h('div', null, h('h2', null, 'See a class as a room'), h('p', null, 'Each course opens as a lecture room with one desk per seat. Taken desks carry a paper and a book; an oxblood paper marks a student whose attendance has fallen below the minimum. Point at a desk to find who sits there.'),
          h('p', { class: 'muted' }, 'The room shown here is an illustration.')),
        room),
      h('section', { class: 'band reveal', id: 'features' }, h('h2', null, 'What the register does'),
        h('ol', { class: 'ledger' }, [
          ['Enrolment that says no', `A full course refuses or waitlists. A term cannot pass ${MAX_CREDITS} credit hours, a missing prerequisite or a timetable clash stops the enrolment.`],
          ['Timetable and rooms', 'Weekly class times per term. A room, a teacher or a student can never be booked twice for the same hour.'],
          ['Class attendance', `Teachers take the register for their own courses. Students see their rate, and anyone under ${MIN_ATTENDANCE}% is flagged.`],
          ['Requests from students', 'Students ask to join or drop a course; the registrar approves or declines with a reason, under the same rules.'],
          ['Marks and standing', 'Marks out of 100 become letter grades and a credit weighted GPA from one grade scale.'],
          ['Transcripts that can be checked', 'Each issued transcript carries a code. Whoever receives it can confirm it here, and the office can withdraw it.'],
        ].map(([title, body]) => h('li', null, h('h3', null, title), h('p', null, body))))),
      calculator(),
      h('section', { class: 'band check reveal', id: 'check' }, h('div', null, h('h2', null, 'Check a transcript'), h('p', null, 'Type the code printed on the transcript.')), codeForm())),
    h('footer', null,
      h('p', null, 'The core rules are also available as SQL Server scripts in ', h('a', { href: 'https://github.com/ShahzebFaisal5649/StudentManagementSystem', rel: 'noreferrer' }, 'the source repository'), '.'),
      h('p', null, '3D models, textures and room lighting: ', h('a', { href: 'https://polyhaven.com', rel: 'noreferrer' }, 'Poly Haven'), ' (CC0). Type: EB Garamond and Source Sans 3 (SIL Open Font License).')));
  reveal(root);
}

export function reveal(root) {
  const items = root.querySelectorAll('.reveal');
  if (reduced.matches || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(entries => entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.08 });
  items.forEach(i => { i.classList.add('wait'); io.observe(i); });
}

export async function verify(root, code) {
  const out = h('div', { 'aria-live': 'polite' });
  root.replaceChildren(h('header', { class: 'top' }, brand(), h('nav', null, h('a', { href: '#/' }, 'Front page'))),
    h('main', { id: 'main', class: 'verify', tabIndex: -1 }, h('h1', null, 'Transcript check'),
      h('p', null, 'Enter the code printed on a transcript to see what this register issued.'), codeForm(), out));
  if (!code) return;
  out.replaceChildren(h('p', { class: 'muted' }, 'Looking it up...'));
  try {
    const data = await api('verify', { query: { code: decodeURIComponent(code) } });
    if (data.revoked) {
      out.replaceChildren(h('div', { class: 'sheet' }, h('p', { class: 'stamp bad' }, 'Withdrawn'), h('h2', null, data.code),
        h('p', null, `This transcript was withdrawn on ${day(data.revokedAt)}. Ask the holder for a new one.`)));
      return;
    }
    const t = data.transcript;
    out.replaceChildren(h('article', { class: 'sheet' }, h('p', { class: 'stamp' }, 'Issued by this register'),
      h('h2', null, t.name), h('p', null, `Code ${data.code}, issued ${day(data.issuedAt)}`),
      h('p', null, `GPA ${t.gpa === null ? 'not graded yet' : t.gpa.toFixed(2)}, ${t.credits} graded credit hours, ${t.standing}`),
      t.terms.map(term => [h('h3', null, term.term), h('div', { class: 'scroll' }, h('table', null,
        h('thead', null, h('tr', null, ['Code', 'Course', 'Credits', 'Grade'].map(x => h('th', null, x)))),
        h('tbody', null, term.courses.map(c => h('tr', null, [['Code', c.code], ['Course', c.name], ['Credits', c.credits], ['Grade', c.grade ?? '-']].map(([k, v]) => h('td', { 'data-label': k }, v)))))))])));
  } catch (e) { out.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message)); }
}

export function signIn(root, { setup, setupEnabled }, done) {
  const error = h('p', { class: 'error', role: 'alert' });
  const field = (label, props) => h('label', { class: 'field' }, h('span', null, label), h('input', { required: true, ...props }));
  const form = h('form', {
    class: 'auth',
    onsubmit: async e => {
      e.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      error.textContent = '';
      try { done(await api(setup ? 'setup' : 'login', { method: 'POST', body: Object.fromEntries(new FormData(form)) })); }
      catch (err) { error.textContent = err.message; button.disabled = false; }
    },
  },
  h('h1', null, setup ? 'Set up this register' : 'Sign in'),
  setup && h('p', { class: 'muted' }, setupEnabled ? 'Create the first administrator. You need the setup token configured on the server.' : 'Setup is switched off. Set ADMIN_SETUP_TOKEN (16 characters or more) on the server, then reload.'),
  setup && field('Setup token', { name: 'token', type: 'password', autocomplete: 'off' }),
  setup && field('Your name', { name: 'name', autocomplete: 'name' }),
  field('Email', { name: 'email', type: 'email', autocomplete: 'username' }),
  field(setup ? 'Password (10 characters or more)' : 'Password', { name: 'password', type: 'password', minLength: setup ? 10 : 1, autocomplete: setup ? 'new-password' : 'current-password' }),
  error, h('button', { class: 'btn primary', type: 'submit', disabled: setup && !setupEnabled }, setup ? 'Create administrator' : 'Sign in'),
  !setup && h('p', { class: 'muted' }, 'Accounts are created by your administrator.'));
  root.replaceChildren(h('header', { class: 'top' }, brand()), h('main', { id: 'main', class: 'centered', tabIndex: -1 }, form, desk()));
}
