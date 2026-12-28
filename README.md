# Student Management System (SQL Server)

A T-SQL database for departments, faculty, courses, students, enrolments and grades.

## What it does

- **Enrolment rules** in one transaction: seat limit per course, 18 credit hours per term, no duplicates
- **Marks to letter grades** through a grade scale table, and credit weighted GPA
- **Reports:** transcript, course summary (average, failures, seats) and department toppers
- Constraints and clear error numbers for every refused operation
- A test script and CI that runs everything on SQL Server 2022

```mermaid
erDiagram
  Departments ||--o{ Faculty : employs
  Departments ||--o{ Courses : offers
  Faculty |o--o{ Courses : teaches
  Students ||--o{ Enrollments : has
  Courses ||--o{ Enrollments : in
```

## Files

| File | Contents |
| --- | --- |
| `sql/01_schema.sql` | Tables, constraints, index, grade scale |
| `sql/02_views.sql` | Results, GPA and course summary views |
| `sql/03_procedures.sql` | `usp_EnrollStudent`, `usp_AssignMarks`, `usp_Transcript`, `usp_DepartmentToppers` |
| `sql/04_seed.sql` | Invented sample data |
| `sql/05_reports.sql` | Sample reports |
| `tests/test.sql` | Checks on grades, GPA and every refusal |

## Run

With `sqlcmd` available (set `SQLCMDSERVER`, `SQLCMDUSER`, `SQLCMDPASSWORD` if not using Windows authentication):

```sh
sh run.sh
```

It creates a new database and stops if one with that name already exists (set `DB=OtherName`).
In SQL Server Management Studio, create a database and run the `sql` files in number order.
