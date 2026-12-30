# Registrar: Student Management System

Departments, faculty, courses, students, enrolment, marks and GPA, in two forms that share the core rules:

- **`web/`** is a web application: a register with accounts and roles, on a small serverless API and Postgres.
- **`sql/`** is the same model for SQL Server: tables, views, stored procedures, reports and tests.

![Front page](docs/screenshots/front.jpg)

Full documentation: [docs/Registrar-Documentation.pdf](docs/Registrar-Documentation.pdf)

## Rules both enforce

- A course has a seat limit. A full course refuses the student or puts them on its waitlist.
- A student takes at most 18 credit hours in a term, and cannot enrol twice in the same course and term.
- Marks out of 100 map to letter grades through one grade scale; GPA is weighted by credit hours.
- A graded enrolment cannot be dropped. Dropping an ungraded one gives the seat to the first waiting student who may take it.

The web application adds further rules that the SQL Server scripts do not have: prerequisites, timetable clashes, class attendance, student requests and verifiable transcripts.

## Web application

- Students, courses, departments, faculty and rooms; CSV import and export; printable transcripts
- Waitlists, term switching, course results, department toppers, grade distribution and academic standing
- Weekly timetable per term; a room, teacher or student cannot be booked twice for the same hour
- Prerequisites with loop checking, which staff can waive for one enrolment
- Class attendance per course, with rates, a 75% flag and CSV export
- Students ask to join or drop courses; the registrar approves or declines with a reason
- In-app notices for enrolments, marks, waitlist moves and answers
- Issued transcripts carry a code that anyone can check on the site; staff can withdraw them
- A 3D lecture room per course with one desk per seat (plain seat grid without WebGL)
- Accounts with four roles, activity log, search with Ctrl K, a GPA calculator that needs no account
- Passwords hashed with scrypt, server-side sessions in HttpOnly cookies, rate limits on sign-in, setup, requests and transcript checks

| Role | Can |
| --- | --- |
| Administrator | Everything a registrar can, plus accounts and the activity log |
| Registrar | Students, courses, rooms, class times, enrolment, requests, reports, transcripts |
| Teacher | Rosters, marks and attendance for their own courses, their timetable |
| Student | Own record, attendance, timetable, requests, notices and transcripts |

![Lecture room](docs/screenshots/lecture-room.jpg)
![Timetable](docs/screenshots/timetable.jpg)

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

The token lets whoever holds it create the first administrator, so keep it out of the repository, chats and screen shares. Finish step 4 soon after deploying. Once an administrator exists the token does nothing, and you can delete `ADMIN_SETUP_TOKEN` from the project settings.

All tables are created on first use in a `registrar` schema, so the database can be shared with other applications.
An existing database from the earlier version is upgraded on the first request; only new tables are added.
A new register is empty. The administrator can add clearly fictional example records from the overview screen.

No email is sent: administrators give people their passwords themselves.

### Assets

3D models, textures and room lighting are from [Poly Haven](https://polyhaven.com) (CC0). Type is EB Garamond and Source Sans 3 (SIL OFL). Details in `web/public/assets/CREDITS.txt`.

### Limits

- Class times are weekly slots; terms have no start or end dates and there is no calendar file export.
- Notices appear inside the app only.
- The lecture room fills desks in register order; it is not a seating plan.
- A transcript check shows the record as it was when issued, not later changes.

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
