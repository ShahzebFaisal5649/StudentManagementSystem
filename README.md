# Registrar: Student Management System

Departments, faculty, courses, students, enrolment, marks and GPA, in two forms that follow the same rules:

- **`web/`** is a web application: a register with accounts and roles, on a small serverless API and Postgres.
- **`sql/`** is the same model for SQL Server: tables, views, stored procedures, reports and tests.

## Rules both enforce

- A course has a seat limit. A full course refuses the student or puts them on its waitlist.
- A student takes at most 18 credit hours in a term, and cannot enrol twice in the same course and term.
- Marks out of 100 map to letter grades through one grade scale; GPA is weighted by credit hours.
- A graded enrolment cannot be dropped. Dropping an ungraded one gives the seat to the first waiting student who is under the credit limit.

## Web application

- Students, courses, departments and faculty; CSV import and export; printable transcripts
- Waitlists, term switching, course results, department toppers, grade distribution and academic standing
- Accounts with four roles: administrator, registrar, teacher (marks for own courses only), student (own record only)
- Activity log, search with Ctrl K, 3D seat view with a plain fallback, a GPA calculator that needs no account
- Passwords hashed with scrypt, server-side sessions in HttpOnly cookies, rate limits on sign-in and setup

### Run it locally

Needs Node 20 or newer. Without `DATABASE_URL` it uses an embedded Postgres (PGlite) stored in `web/.data`.

```sh
cd web
npm install
ADMIN_SETUP_TOKEN=choose-a-long-random-value npm start   # http://localhost:3000
npm test
```

On PowerShell: `$env:ADMIN_SETUP_TOKEN = "choose-a-long-random-value"; npm start`.

### Deploy to Vercel

1. Import the repository and set **Root Directory** to `web`.
2. Set `DATABASE_URL` to a Postgres connection string (`POSTGRES_URL` also works).
3. Set `ADMIN_SETUP_TOKEN` to a random value of at least 16 characters.
4. Open the site, choose **Set up this register** and enter the token. This works only while there is no administrator.

All tables are created on first use in a `registrar` schema, so the database can be shared with other applications.
A new register is empty. The administrator can add clearly fictional example records from the overview screen.

No email is sent: administrators give people their passwords themselves.

## SQL Server scripts

```mermaid
erDiagram
  Departments ||--o{ Faculty : employs
  Departments ||--o{ Courses : offers
  Faculty |o--o{ Courses : teaches
  Students ||--o{ Enrollments : has
  Courses ||--o{ Enrollments : in
  Students ||--o{ Waitlist : waits
  Courses ||--o{ Waitlist : for
```

| File | Contents |
| --- | --- |
| `sql/01_schema.sql` | Tables, constraints, index, grade scale |
| `sql/02_views.sql` | Results, GPA, course summary and academic standing views |
| `sql/03_procedures.sql` | Enrol, drop, assign marks, transcript, department toppers |
| `sql/04_seed.sql` | Fictional example data |
| `sql/05_reports.sql` | Example reports |
| `tests/test.sql` | Checks on grades, GPA, the waitlist and every refusal |

With `sqlcmd` available (set `SQLCMDSERVER`, `SQLCMDUSER`, `SQLCMDPASSWORD` if not using Windows authentication):

```sh
sh run.sh
```

It creates a new database and stops if one with that name already exists (set `DB=OtherName`).
In SQL Server Management Studio, create a database and run the `sql` files in number order.

The web application does not connect to SQL Server; it keeps its own Postgres database.
