-- Invented sample data.
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
INSERT INTO dbo.Departments (DepartmentName) VALUES (N'Computer Science'), (N'Mathematics');

INSERT INTO dbo.Faculty (FullName, Email, DepartmentID) VALUES
    (N'Teacher One', N'teacher1@example.com', 1),
    (N'Teacher Two', N'teacher2@example.com', 2);

INSERT INTO dbo.Courses (CourseCode, CourseName, Credits, Capacity, DepartmentID, FacultyID) VALUES
    ('CS101', N'Introduction to Programming', 3, 30, 1, 1),
    ('CS201', N'Data Structures',             3,  5, 1, 1),
    ('CS301', N'Database Systems',            3, 30, 1, 1),
    ('MT101', N'Calculus',                    4, 30, 2, 2),
    ('MT201', N'Linear Algebra',              3, 30, 2, 2);

INSERT INTO dbo.Students (FullName, Email, Age) VALUES
    (N'Amna',  N'amna@example.com', 19), (N'Bilal', N'bilal@example.com', 21),
    (N'Chen',  N'chen@example.com', 20), (N'Daniya', N'daniya@example.com', 22),
    (N'Evan',  N'evan@example.com', 20), (N'Fiza',  N'fiza@example.com', 19);
GO

DECLARE @plan TABLE (StudentID int, CourseCode varchar(10), Marks decimal(5,2));
INSERT INTO @plan VALUES
    (1,'CS101',91),(1,'MT101',84),(1,'CS201',88),
    (2,'CS101',72),(2,'MT101',65),(2,'CS301',79),
    (3,'CS201',95),(3,'MT201',89),
    (4,'CS101',48),(4,'CS201',62),
    (5,'MT101',77),(5,'CS201',70),
    (6,'CS101',83),(6,'MT201',58),(6,'CS201',74);

DECLARE @s int, @c varchar(10), @m decimal(5,2);
DECLARE rows_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT StudentID, CourseCode, Marks FROM @plan;
OPEN rows_cursor;
FETCH NEXT FROM rows_cursor INTO @s, @c, @m;
WHILE @@FETCH_STATUS = 0
BEGIN
    EXEC dbo.usp_EnrollStudent @s, @c, 'Fall-2024';
    EXEC dbo.usp_AssignMarks @s, @c, 'Fall-2024', @m;
    FETCH NEXT FROM rows_cursor INTO @s, @c, @m;
END;
CLOSE rows_cursor;
DEALLOCATE rows_cursor;
GO
