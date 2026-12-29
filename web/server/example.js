// Starter records an administrator can add to an empty register, to see how the screens work.
// Every person here is fictional and uses the reserved example.edu domain.
import { PASS_MARKS, currentTerm, previousTerm } from '../public/js/rules.js';

export async function exampleData(q, user, enroll) {
  const insert = async (table, columns, rows) => {
    const out = [];
    for (const row of rows)
      out.push((await q(`insert into registrar.${table} (${columns}) values (${row.map((_, i) => `$${i + 1}`).join(',')}) returning id`, row))[0].id);
    return out;
  };
  const [cs, math, biz] = await insert('departments', 'name', [['Computer Science'], ['Mathematics'], ['Business']]);
  const [hina, omar, sara] = await insert('faculty', 'full_name, email, department_id',
    [['Hina Qureshi', 'hina.qureshi@example.edu', cs], ['Omar Farooq', 'omar.farooq@example.edu', math], ['Sara Malik', 'sara.malik@example.edu', biz]]);
  const [a1, lab, hallB] = await insert('rooms', 'name, capacity', [['Room A1', 32], ['Computer Lab 2', 30], ['Lecture Hall B', 60]]);
  const courses = await insert('courses', 'code, name, credits, capacity, department_id, faculty_id', [
    ['CS101', 'Introduction to Programming', 3, 30, cs, hina], ['CS201', 'Data Structures', 3, 9, cs, hina],
    ['CS301', 'Database Systems', 3, 16, cs, hina], ['MT101', 'Calculus', 4, 32, math, omar],
    ['MT201', 'Linear Algebra', 3, 18, math, omar], ['BA110', 'Principles of Management', 3, 30, biz, sara],
    ['BA210', 'Organisational Behaviour', 3, 24, biz, sara]]);
  const [CS101, CS201, CS301, MT101, MT201, BA110, BA210] = courses.keys();
  for (const [course, requires] of [[CS201, CS101], [CS301, CS201], [MT201, MT101], [BA210, BA110]])
    await q('insert into registrar.prerequisites (course_id, requires_id) values ($1,$2)', [courses[course], courses[requires]]);

  const now = currentTerm(), before = previousTerm(now), earlier = previousTerm(before);
  // [course, day, start, room]. No two share a day and hour, so nobody can clash.
  const slots = [[CS101, 1, 540, lab], [CS101, 3, 540, lab], [CS201, 1, 660, a1], [CS201, 3, 660, a1], [CS301, 2, 540, lab], [CS301, 4, 540, lab],
    [MT101, 2, 660, hallB], [MT101, 4, 660, hallB], [MT201, 1, 840, a1], [MT201, 3, 840, a1], [BA110, 2, 840, hallB], [BA110, 5, 540, hallB],
    [BA210, 4, 840, a1], [BA210, 5, 660, a1]];
  for (const [course, day, start, room] of slots)
    await q('insert into registrar.meetings (course_id, term, day, start_min, end_min, room_id) values ($1,$2,$3,$4,$5,$6)',
      [courses[course], now, day, start, start + 90, room]);

  const people = ['Amna Raza', 'Bilal Ahmed', 'Chen Wei', 'Daniya Khan', 'Evan Brooks', 'Fiza Noor', 'Gabriel Santos', 'Hamza Iqbal', 'Ines Duarte', 'Jibran Ali',
    'Kiran Shah', 'Liam Carter', 'Maryam Saeed', 'Noor Fatima', 'Owen Blake', 'Parisa Jamil', 'Rafay Hussain', 'Sana Tariq', 'Tomas Silva', 'Usman Ghani',
    'Vera Novak', 'Waleed Anwar', 'Xin Li', 'Yusra Imran', 'Zain Abbas', 'Areeba Aslam',
    // First year students, who have no earlier terms.
    'Ayaan Mirza', 'Bela Fischer', 'Cyrus Daruwala', 'Dua Sheikh', 'Elif Kaya', 'Faris Nadeem', 'Grace Okafor', 'Hasan Raza',
    'Iman Akhtar', 'Jonas Weber', 'Komal Bashir', 'Lucas Moreau', 'Mina Yousaf', 'Nabeel Khan'];
  const students = await insert('students', 'full_name, email, age',
    people.map((n, i) => [n, `${n.toLowerCase().replace(/ /g, '.')}@example.edu`, 18 + (i % 6)]));

  const FIRST_YEAR = 26;
  const passed = students.map(() => new Set());
  const load = students.map(() => ({}));
  const take = async (s, c, term, waitlist = false) => {
    const out = await enroll(q, user, students[s], courses[c], term, waitlist);
    if (!out.waitlisted) load[s][term] = (load[s][term] || 0) + 1;
    return out;
  };
  const grade = async (s, c, term) => {
    const marks = 46 + ((s * 17 + c * 29 + term.length) % 50);
    await q('update registrar.enrollments set marks = $1 where student_id = $2 and course_id = $3 and term = $4', [marks, students[s], courses[c], term]);
    if (marks >= PASS_MARKS) passed[s].add(c);
  };
  for (const [term, wanted] of [
    [earlier, s => [CS101, MT101, s % 2 ? BA110 : null]],
    [before, s => [passed[s].has(CS101) && s < 14 ? CS201 : null, passed[s].has(MT101) && s % 3 === 0 ? MT201 : null, !passed[s].has(BA110) && s % 2 === 0 ? BA110 : null]],
  ]) {
    for (const s of [...students.keys()].slice(0, FIRST_YEAR)) {
      // The hall-sized first year course has room for everyone; smaller ones take the first who fit.
      for (const c of wanted(s).filter(c => c !== null)) {
        const [seat] = await q('select (select count(*) from registrar.enrollments where course_id = $1 and term = $2)::int < capacity as free from registrar.courses where id = $1', [courses[c], term]);
        if (!seat.free) continue;
        await take(s, c, term);
        await grade(s, c, term);
      }
    }
  }
  let waitlisted = 0;
  for (const s of students.keys()) {
    const wanted = s >= FIRST_YEAR ? [CS101, MT101, s % 5 ? BA110 : null].filter(c => c !== null) : [
      passed[s].has(CS201) && !passed[s].has(CS301) ? CS301 : passed[s].has(CS101) && !passed[s].has(CS201) ? CS201 : !passed[s].has(CS101) ? CS101 : null,
      passed[s].has(MT101) && !passed[s].has(MT201) && s % 2 === 0 ? MT201 : null,
      passed[s].has(BA110) && s % 3 !== 0 ? BA210 : !passed[s].has(BA110) && s % 4 < 2 ? BA110 : null,
      s % 5 === 0 ? (passed[s].has(MT101) ? null : MT101) : null,
    ].filter(c => c !== null);
    for (const c of wanted) {
      const [seat] = await q('select (select count(*) from registrar.enrollments where course_id = $1 and term = $2)::int < capacity as free from registrar.courses where id = $1', [courses[c], now]);
      if (seat.free) await take(s, c, now);
      else if (c === CS201 && waitlisted < 3) { await take(s, c, now, true); waitlisted++; }
    }
  }

  // Eight weekly registers per course, ending last week.
  const today = new Date();
  for (const [c, course] of courses.entries()) {
    const weekday = slots.find(x => x[0] === c)[1];
    const roster = await q('select student_id from registrar.enrollments where course_id = $1 and term = $2 order by student_id', [course, now]);
    if (!roster.length) continue;
    for (let week = 8; week >= 1; week--) {
      const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - week * 7));
      date.setUTCDate(date.getUTCDate() + weekday - date.getUTCDay());
      const [session] = await q('insert into registrar.class_sessions (course_id, term, held_on) values ($1,$2,$3) returning id', [course, now, date.toISOString().slice(0, 10)]);
      for (const { student_id: s } of roster) {
        const roll = (s * 13 + week * 7 + c * 5) % 23;
        const status = s % 9 === 4 && week % 2 ? 'absent' : roll === 0 ? 'absent' : roll === 1 ? 'late' : roll === 2 ? 'excused' : 'present';
        await q('insert into registrar.attendance (session_id, student_id, status) values ($1,$2,$3)', [session.id, s, status]);
      }
    }
  }

  // Two requests waiting for the registrar.
  let asked = 0;
  for (const s of students.keys()) {
    if (asked === 2 || !passed[s].has(BA110)) continue;
    const [has] = await q('select 1 from registrar.enrollments where student_id = $1 and course_id = $2 and term = $3', [students[s], courses[BA210], now]);
    if (has) continue;
    await q(`insert into registrar.requests (student_id, course_id, term, kind, note) values ($1,$2,$3,'enrol',$4)`,
      [students[s], courses[BA210], now, asked ? 'I need this course for my minor.' : 'My timetable is free on Thursday afternoon.']);
    asked++;
  }
}
