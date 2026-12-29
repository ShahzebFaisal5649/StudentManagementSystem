// Academic rules shared by the server and the browser. They mirror sql/01_schema.sql and sql/03_procedures.sql.
export const MAX_CREDITS = 18;
export const PASS_MARKS = 50;
export const MIN_AGE = 16;
export const GRADES = [
  [85, 'A', 4.0], [80, 'A-', 3.67], [75, 'B+', 3.33], [70, 'B', 3.0],
  [65, 'C+', 2.33], [60, 'C', 2.0], [50, 'D', 1.0], [0, 'F', 0.0],
];
export const gradeFor = marks => {
  if (marks === null || marks === undefined || marks === '') return null;
  const [, letter, points] = GRADES.find(([min]) => Number(marks) >= min);
  return { letter, points };
};
// Credit weighted GPA over graded rows, or null when nothing is graded.
export function gpa(rows) {
  let credits = 0, points = 0;
  for (const r of rows) {
    const g = gradeFor(r.marks);
    if (!g) continue;
    credits += Number(r.credits);
    points += g.points * Number(r.credits);
  }
  return credits ? { gpa: Math.round(points / credits * 100 + 1e-9) / 100, credits } : null;
}
export const standing = value => value === null || value === undefined ? 'Not graded yet'
  : value >= 3.5 ? "Dean's list" : value >= 2 ? 'Good standing' : 'Academic probation';
export const TERM = /^(Spring|Summer|Fall)-20\d\d$/;
export const termOrder = t => Number(t.slice(-4)) * 10 + { Spring: 1, Summer: 2, Fall: 3 }[t.split('-')[0]];
