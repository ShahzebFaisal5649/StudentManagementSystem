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

// Spring runs January to May, Summer June to August, Fall September to December.
export const currentTerm = (now = new Date()) => `${now.getMonth() < 5 ? 'Spring' : now.getMonth() < 8 ? 'Summer' : 'Fall'}-${now.getFullYear()}`;
export const previousTerm = t => {
  const [season, year] = t.split('-');
  return season === 'Fall' ? `Spring-${year}` : `Fall-${Number(year) - 1}`;
};
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const overlaps = (a, b) => a.day === b.day && a.start_min < b.end_min && b.start_min < a.end_min;
export const MIN_ATTENDANCE = 75;
export const ATTENDANCE = ['present', 'late', 'absent', 'excused'];
// Present and late count as attended; excused sessions are left out of the count.
export function attendanceRate(statuses) {
  const counted = statuses.filter(s => s !== 'excused');
  return counted.length ? Math.round(counted.filter(s => s !== 'absent').length / counted.length * 100) : null;
}
