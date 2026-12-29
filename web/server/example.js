// Starter records an administrator can add to an empty register, to see how the screens work.
// Every person here is fictional and uses the reserved example.edu domain.
export async function exampleData(q, user, enroll) {
  const ids = async (sql, rows) => {
    const out = [];
    for (const row of rows) out.push((await q(sql, row))[0].id);
    return out;
  };
  const [cs, math, biz] = await ids('insert into registrar.departments (name) values ($1) returning id',
    [['Computer Science'], ['Mathematics'], ['Business']]);
  const [hina, omar, sara] = await ids('insert into registrar.faculty (full_name, email, department_id) values ($1,$2,$3) returning id',
    [['Hina Qureshi', 'hina.qureshi@example.edu', cs], ['Omar Farooq', 'omar.farooq@example.edu', math], ['Sara Malik', 'sara.malik@example.edu', biz]]);
  const courses = await ids('insert into registrar.courses (code, name, credits, capacity, department_id, faculty_id) values ($1,$2,$3,$4,$5,$6) returning id', [
    ['CS101', 'Introduction to Programming', 3, 12, cs, hina], ['CS201', 'Data Structures', 3, 5, cs, hina],
    ['CS301', 'Database Systems', 3, 10, cs, hina], ['MT101', 'Calculus', 4, 12, math, omar],
    ['MT201', 'Linear Algebra', 3, 8, math, omar], ['BA110', 'Principles of Management', 3, 15, biz, sara]]);
  const people = ['Amna Raza', 'Bilal Ahmed', 'Chen Wei', 'Daniya Khan', 'Evan Brooks', 'Fiza Noor', 'Gabriel Santos', 'Hamza Iqbal', 'Ines Duarte', 'Jibran Ali'];
  const students = await ids('insert into registrar.students (full_name, email, age) values ($1,$2,$3) returning id',
    people.map((n, i) => [n, `${n.toLowerCase().replace(/ /g, '.')}@example.edu`, 18 + (i % 6)]));
  // [student, course, marks or null]
  const past = [[0, 0, 91], [0, 3, 84], [0, 1, 88], [1, 0, 72], [1, 3, 65], [1, 2, 79], [2, 1, 95], [2, 4, 89], [3, 0, 48], [3, 1, 62],
    [4, 3, 77], [4, 1, 70], [5, 0, 83], [5, 4, 58], [5, 1, 74], [6, 5, 81], [6, 0, 66], [7, 5, 54], [7, 3, 45], [8, 2, 92], [9, 5, 73]];
  const current = [[0, 2], [0, 4], [1, 1], [1, 5], [2, 2], [2, 0], [3, 2], [3, 5], [4, 1], [5, 2], [6, 1], [6, 3], [7, 1], [8, 1], [8, 3], [9, 0]];
  const year = new Date().getFullYear();
  for (const [s, c, marks] of past) {
    await enroll(q, user, students[s], courses[c], `Spring-${year}`);
    await q('update registrar.enrollments set marks = $1 where student_id = $2 and course_id = $3', [marks, students[s], courses[c]]);
  }
  for (const [s, c] of current) await enroll(q, user, students[s], courses[c], `Fall-${year}`);
  await enroll(q, user, students[9], courses[1], `Fall-${year}`, true);
}
