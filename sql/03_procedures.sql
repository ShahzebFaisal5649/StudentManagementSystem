SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Enrols a student unless the course is full or the term would exceed 18 credit hours.
CREATE OR ALTER PROCEDURE dbo.usp_EnrollStudent
    @StudentID int, @CourseCode varchar(10), @Term varchar(12)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @CourseID int, @Capacity int, @Credits int;

    BEGIN TRY
        BEGIN TRANSACTION;

        -- The update lock stops two sessions from taking the last seat.
        SELECT @CourseID = CourseID, @Capacity = Capacity, @Credits = Credits
        FROM dbo.Courses WITH (UPDLOCK, HOLDLOCK)
        WHERE CourseCode = @CourseCode;

        IF @CourseID IS NULL THROW 50001, 'Unknown course.', 1;
        IF NOT EXISTS (SELECT 1 FROM dbo.Students WHERE StudentID = @StudentID)
            THROW 50002, 'Unknown student.', 1;
        IF EXISTS (SELECT 1 FROM dbo.Enrollments
                   WHERE StudentID = @StudentID AND CourseID = @CourseID AND Term = @Term)
            THROW 50003, 'Student is already enrolled in this course this term.', 1;
        IF (SELECT COUNT(*) FROM dbo.Enrollments WHERE CourseID = @CourseID AND Term = @Term) >= @Capacity
            THROW 50004, 'Course is full.', 1;
        IF @Credits + ISNULL((SELECT SUM(c.Credits)
                              FROM dbo.Enrollments e WITH (UPDLOCK, HOLDLOCK)
                              JOIN dbo.Courses c ON c.CourseID = e.CourseID
                              WHERE e.StudentID = @StudentID AND e.Term = @Term), 0) > 18
            THROW 50005, 'Term limit of 18 credit hours exceeded.', 1;

        INSERT INTO dbo.Enrollments (StudentID, CourseID, Term) VALUES (@StudentID, @CourseID, @Term);
        COMMIT;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        THROW;
    END CATCH
END;
GO

CREATE OR ALTER PROCEDURE dbo.usp_AssignMarks
    @StudentID int, @CourseCode varchar(10), @Term varchar(12), @Marks decimal(6,2)
AS
BEGIN
    SET NOCOUNT ON;
    IF @Marks IS NULL OR @Marks < 0 OR @Marks > 100 THROW 50006, 'Marks must be between 0 and 100.', 1;

    UPDATE e SET Marks = @Marks
    FROM dbo.Enrollments e
    JOIN dbo.Courses c ON c.CourseID = e.CourseID
    WHERE e.StudentID = @StudentID AND c.CourseCode = @CourseCode AND e.Term = @Term;

    IF @@ROWCOUNT = 0 THROW 50007, 'No matching enrolment.', 1;
END;
GO

CREATE OR ALTER PROCEDURE dbo.usp_Transcript
    @StudentID int
AS
BEGIN
    SET NOCOUNT ON;
    SELECT Term, CourseCode, CourseName, Credits, Marks, Letter
    FROM dbo.vw_Results
    WHERE StudentID = @StudentID
    ORDER BY Term, CourseCode;

    SELECT FullName, CreditsGraded, GPA FROM dbo.vw_StudentGPA WHERE StudentID = @StudentID;
END;
GO

-- Top students per department of the courses they took.
CREATE OR ALTER PROCEDURE dbo.usp_DepartmentToppers
    @Top int = 3
AS
BEGIN
    SET NOCOUNT ON;
    WITH scores AS (
        SELECT c.DepartmentID, r.StudentID, r.FullName,
               CAST(SUM(r.GradePoints * r.Credits) / SUM(r.Credits) AS decimal(3,2)) AS GPA
        FROM dbo.vw_Results r
        JOIN dbo.Courses c ON c.CourseID = r.CourseID
        WHERE r.Marks IS NOT NULL
        GROUP BY c.DepartmentID, r.StudentID, r.FullName
    ), ranked AS (
        SELECT *, DENSE_RANK() OVER (PARTITION BY DepartmentID ORDER BY GPA DESC) AS Position
        FROM scores
    )
    SELECT d.DepartmentName, ranked.Position, ranked.FullName, ranked.GPA
    FROM ranked
    JOIN dbo.Departments d ON d.DepartmentID = ranked.DepartmentID
    WHERE ranked.Position <= @Top
    ORDER BY d.DepartmentName, ranked.Position, ranked.FullName;
END;
GO
