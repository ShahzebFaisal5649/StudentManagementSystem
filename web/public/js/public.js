// Screens for people who are not signed in: the front page, sign-in, first-time setup and a GPA calculator.
import { h, api, reduced } from './ui.js';
import { gpa, gradeFor, standing, GRADES, MAX_CREDITS } from './rules.js';
import { towers } from './towers.js';

export const brand = () => h('a', { class: 'brand', href: '#/' }, h('i', { 'aria-hidden': 'true' }), 'Registrar');

function calculator() {
  const out = h('output', { class: 'big' }, '-');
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
    out.textContent = result ? result.gpa.toFixed(2) : '-';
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
  return h('section', { class: 'calc reveal', id: 'calculator' },
    h('div', null, h('h2', null, 'Term GPA calculator'), h('p', null, 'Works without an account. Nothing you type here leaves your browser.'),
      h('table', null, h('thead', null, h('tr', null, h('th'), h('th', null, 'Credits'), h('th', null, 'Marks'), h('th', null, 'Grade'))), body),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (body.rows.length < 10) add(); update(); } }, 'Add a course')),
    h('div', { class: 'result' }, h('span', null, 'GPA'), out, note,
      h('dl', null, GRADES.map(([min, letter, points]) => [h('dt', null, `${letter}`), h('dd', null, `${min}+ = ${points.toFixed(2)}`)]))));
}

export function landing(root, status) {
  // An illustration of the seat view, not anyone's records.
  const hero = towers([['A', 9, 12], ['B', 5, 5], ['C', 7, 10], ['D', 12, 14], ['E', 3, 8], ['F', 11, 11]]
    .map(([k, value, max]) => ({ label: `Room ${k}`, value, max, note: `${value} of ${max} seats taken` })), { label: 'Illustration of courses as towers of seats' });
  const enter = !status.available ? null
    : status.needsSetup ? h('a', { class: 'btn primary', href: '#/setup' }, 'Set up this register')
      : h('a', { class: 'btn primary', href: '#/login' }, 'Sign in');
  root.replaceChildren(
    h('header', { class: 'top' }, brand(), h('nav', null, h('a', { href: '#calculator', onclick: e => { e.preventDefault(); document.getElementById('calculator').scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth' }); } }, 'GPA calculator'), enter?.cloneNode(true))),
    h('main', { id: 'main', class: 'landing' },
      h('section', { class: 'hero' },
        h('div', null, h('h1', null, 'Every seat, every mark, one register.'),
          h('p', null, 'Enrol students against real seat and credit limits, record marks, and read transcripts, course results and department toppers from the same records.'),
          !status.available && h('p', { class: 'notice' }, 'Accounts are unavailable right now. The GPA calculator still works.'),
          h('div', { class: 'actions' }, enter)),
        hero),
      h('section', { class: 'rules' }, [
        ['01', 'Enrolment that says no', `A full course refuses a new student or puts them on the waitlist. A term cannot pass ${MAX_CREDITS} credit hours. Nobody is enrolled twice.`],
        ['02', 'Grades worked out for you', 'Teachers enter marks out of 100. Letters and the credit weighted GPA follow from one grade scale.'],
        ['03', 'Four kinds of account', 'Administrators manage accounts, registrars keep records, teachers mark their own courses, students read their own transcript.'],
      ].map(([n, title, body]) => h('article', { class: 'reveal' }, h('b', null, n), h('h3', null, title), h('p', null, body)))),
      calculator()),
    h('footer', null, h('p', null, 'The same rules are available as SQL Server scripts in ', h('a', { href: 'https://github.com/ShahzebFaisal5649/StudentManagementSystem', rel: 'noreferrer' }, 'the source repository'), '.')));
  reveal(root);
}

export function reveal(root) {
  const items = root.querySelectorAll('.reveal');
  if (reduced.matches || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(entries => entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.15 });
  items.forEach(i => { i.classList.add('wait'); io.observe(i); });
}

export function signIn(root, { setup, setupEnabled }, done) {
  const error = h('p', { class: 'error', role: 'alert' });
  const field = (label, props) => h('label', { class: 'field' }, h('span', null, label), h('input', { required: true, ...props }));
  const form = h('form', {
    class: 'card auth',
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
  root.replaceChildren(h('header', { class: 'top' }, brand()), h('main', { id: 'main', class: 'centered' }, form));
}
