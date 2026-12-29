SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER VIEW dbo.vw_Results AS
SELECT e.EnrollmentID, e.StudentID, s.FullName, c.CourseID, c.CourseCode, c.CourseName,
       c.Credits, e.Term, e.Marks, g.Letter, g.GradePoints
FROM dbo.Enrollments e
JOIN dbo.Students s ON s.StudentID = e.StudentID
JOIN dbo.Courses  c ON c.CourseID  = e.CourseID
OUTER APPLY (SELECT TOP (1) Letter, GradePoints
             FROM dbo.GradeScale
             WHERE e.Marks >= MinMarks
             ORDER BY MinMarks DESC) g;
GO

-- Credit weighted GPA over graded courses.
CREATE OR ALTER VIEW dbo.vw_StudentGPA AS
SELECT StudentID, FullName,
       SUM(Credits) AS CreditsGraded,
       CAST(SUM(GradePoints * Credits) / SUM(Credits) AS decimal(3,2)) AS GPA
FROM dbo.vw_Results
WHERE Marks IS NOT NULL
GROUP BY StudentID, FullName;
GO

CREATE OR ALTER VIEW dbo.vw_CourseSummary AS
SELECT c.CourseCode, c.CourseName, e.Term,
       COUNT(e.EnrollmentID) AS Enrolled,
       c.Capacity,
       CAST(AVG(e.Marks) AS decimal(5,2)) AS AverageMarks,
       SUM(CASE WHEN e.Marks < 50 THEN 1 ELSE 0 END) AS Failed
FROM dbo.Courses c
JOIN dbo.Enrollments e ON e.CourseID = c.CourseID
GROUP BY c.CourseCode, c.CourseName, e.Term, c.Capacity;
GO

CREATE OR ALTER VIEW dbo.vw_AcademicStanding AS
SELECT StudentID, FullName, CreditsGraded, GPA,
       CASE WHEN GPA >= 3.50 THEN 'Dean''s list'
            WHEN GPA >= 2.00 THEN 'Good standing'
            ELSE 'Academic probation' END AS Standing
FROM dbo.vw_StudentGPA;
GO
