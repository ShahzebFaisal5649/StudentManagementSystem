SET NOCOUNT ON;
PRINT '== Transcript: student 1 ==';
EXEC dbo.usp_Transcript 1;

PRINT '== Course summary ==';
SELECT CourseCode, Enrolled, Capacity, AverageMarks, Failed FROM dbo.vw_CourseSummary ORDER BY CourseCode;

PRINT '== Department toppers ==';
EXEC dbo.usp_DepartmentToppers @Top = 3;
GO

PRINT '== Academic standing ==';
SELECT FullName, GPA, Standing FROM dbo.vw_AcademicStanding ORDER BY GPA DESC, FullName;
GO
