-- Tables, constraints and indexes. Run in an empty database.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE TABLE dbo.Departments (
    DepartmentID   int IDENTITY(1,1) CONSTRAINT PK_Departments PRIMARY KEY,
    DepartmentName nvarchar(100) NOT NULL CONSTRAINT UQ_Departments_Name UNIQUE
);

CREATE TABLE dbo.Faculty (
    FacultyID    int IDENTITY(1,1) CONSTRAINT PK_Faculty PRIMARY KEY,
    FullName     nvarchar(80)  NOT NULL,
    Email        nvarchar(120) NOT NULL CONSTRAINT UQ_Faculty_Email UNIQUE,
    DepartmentID int NOT NULL CONSTRAINT FK_Faculty_Department REFERENCES dbo.Departments
);

CREATE TABLE dbo.Courses (
    CourseID     int IDENTITY(1,1) CONSTRAINT PK_Courses PRIMARY KEY,
    CourseCode   varchar(10)   NOT NULL CONSTRAINT UQ_Courses_Code UNIQUE,
    CourseName   nvarchar(100) NOT NULL,
    Credits      tinyint NOT NULL CONSTRAINT CK_Courses_Credits CHECK (Credits BETWEEN 1 AND 6),
    Capacity     int     NOT NULL CONSTRAINT CK_Courses_Capacity CHECK (Capacity > 0),
    DepartmentID int NOT NULL CONSTRAINT FK_Courses_Department REFERENCES dbo.Departments,
    FacultyID    int NULL     CONSTRAINT FK_Courses_Faculty    REFERENCES dbo.Faculty
);

CREATE TABLE dbo.Students (
    StudentID int IDENTITY(1,1) CONSTRAINT PK_Students PRIMARY KEY,
    FullName  nvarchar(80)  NOT NULL,
    Email     nvarchar(120) NOT NULL CONSTRAINT UQ_Students_Email UNIQUE,
    Age       tinyint NOT NULL CONSTRAINT CK_Students_Age CHECK (Age >= 16)
);

-- One row per student, course and term. Marks stay NULL until graded.
CREATE TABLE dbo.Enrollments (
    EnrollmentID int IDENTITY(1,1) CONSTRAINT PK_Enrollments PRIMARY KEY,
    StudentID    int NOT NULL CONSTRAINT FK_Enrollments_Student REFERENCES dbo.Students ON DELETE CASCADE,
    CourseID     int NOT NULL CONSTRAINT FK_Enrollments_Course  REFERENCES dbo.Courses,
    Term         varchar(12) NOT NULL,
    EnrolledOn   date NOT NULL CONSTRAINT DF_Enrollments_Date DEFAULT CAST(SYSDATETIME() AS date),
    Marks        decimal(5,2) NULL CONSTRAINT CK_Enrollments_Marks CHECK (Marks BETWEEN 0 AND 100),
    CONSTRAINT UQ_Enrollments UNIQUE (StudentID, CourseID, Term)
);

CREATE INDEX IX_Enrollments_Course ON dbo.Enrollments (CourseID, Term) INCLUDE (Marks);

-- Students waiting for a seat, served oldest first.
CREATE TABLE dbo.Waitlist (
    WaitlistID int IDENTITY(1,1) CONSTRAINT PK_Waitlist PRIMARY KEY,
    StudentID  int NOT NULL CONSTRAINT FK_Waitlist_Student REFERENCES dbo.Students ON DELETE CASCADE,
    CourseID   int NOT NULL CONSTRAINT FK_Waitlist_Course  REFERENCES dbo.Courses  ON DELETE CASCADE,
    Term       varchar(12) NOT NULL,
    AddedAt    datetime2 NOT NULL CONSTRAINT DF_Waitlist_AddedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Waitlist UNIQUE (StudentID, CourseID, Term)
);

CREATE TABLE dbo.GradeScale (
    MinMarks    decimal(5,2) NOT NULL CONSTRAINT PK_GradeScale PRIMARY KEY,
    Letter      varchar(2)   NOT NULL,
    GradePoints decimal(3,2) NOT NULL
);

INSERT INTO dbo.GradeScale (MinMarks, Letter, GradePoints) VALUES
    (85, 'A', 4.00), (80, 'A-', 3.67), (75, 'B+', 3.33), (70, 'B', 3.00),
    (65, 'C+', 2.33), (60, 'C', 2.00), (50, 'D', 1.00), (0, 'F', 0.00);
GO
