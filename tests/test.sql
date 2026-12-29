-- Run after scripts 01-04 on a fresh database. Any failed check raises an error.
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;

CREATE TABLE #failures (Name nvarchar(100));

IF (SELECT COUNT(*) FROM dbo.Enrollments) <> 15 INSERT #failures VALUES (N'seed has 15 enrolments');
IF NOT EXISTS (SELECT 1 FROM dbo.vw_StudentGPA WHERE StudentID = 1 AND GPA = 3.87)
    INSERT #failures VALUES (N'GPA is weighted by credit hours');
IF NOT EXISTS (SELECT 1 FROM dbo.vw_Results WHERE StudentID = 4 AND CourseCode = 'CS101' AND Letter = 'F')
    INSERT #failures VALUES (N'48 marks is an F');

-- Each statement below must be refused with the given error number.
BEGIN TRY EXEC dbo.usp_EnrollStudent 1, 'XX999', 'Fall-2024'; INSERT #failures VALUES (N'unknown course'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50001 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

BEGIN TRY EXEC dbo.usp_EnrollStudent 999, 'CS101', 'Fall-2024'; INSERT #failures VALUES (N'unknown student'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50002 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

BEGIN TRY EXEC dbo.usp_EnrollStudent 1, 'CS101', 'Fall-2024'; INSERT #failures VALUES (N'double enrolment'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50003 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

-- CS201 has 5 seats and all are taken.
BEGIN TRY EXEC dbo.usp_EnrollStudent 2, 'CS201', 'Fall-2024'; INSERT #failures VALUES (N'full course'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50004 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

BEGIN TRY EXEC dbo.usp_AssignMarks 1, 'CS101', 'Fall-2024', 101; INSERT #failures VALUES (N'marks over 100'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50006 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

BEGIN TRY EXEC dbo.usp_AssignMarks 1, 'CS301', 'Fall-2024', 50; INSERT #failures VALUES (N'not enrolled'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50007 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

-- 18 credit hour limit: add 3-credit courses until the sixth is one too many.
INSERT INTO dbo.Courses (CourseCode, CourseName, Credits, Capacity, DepartmentID)
SELECT CONCAT('T', n), CONCAT(N'Test ', n), 3, 5, 1 FROM (VALUES (1),(2),(3),(4),(5),(6),(7)) v(n);
EXEC dbo.usp_EnrollStudent 3, 'T1', 'Spring-2025';
EXEC dbo.usp_EnrollStudent 3, 'T2', 'Spring-2025';
EXEC dbo.usp_EnrollStudent 3, 'T3', 'Spring-2025';
EXEC dbo.usp_EnrollStudent 3, 'T4', 'Spring-2025';
EXEC dbo.usp_EnrollStudent 3, 'T5', 'Spring-2025';
EXEC dbo.usp_EnrollStudent 3, 'T6', 'Spring-2025';
BEGIN TRY EXEC dbo.usp_EnrollStudent 3, 'T7', 'Spring-2025'; INSERT #failures VALUES (N'credit limit'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50005 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

-- Waitlist: T1 gets one seat, student 2 waits and takes it when student 1 drops.
EXEC dbo.usp_EnrollStudent 1, 'T1', 'Summer-2025';
UPDATE dbo.Courses SET Capacity = 1 WHERE CourseCode = 'T1';
EXEC dbo.usp_EnrollStudent 2, 'T1', 'Summer-2025', @Waitlist = 1;
IF NOT EXISTS (SELECT 1 FROM dbo.Waitlist WHERE StudentID = 2) INSERT #failures VALUES (N'full course goes to waitlist');
BEGIN TRY EXEC dbo.usp_EnrollStudent 2, 'T1', 'Summer-2025', @Waitlist = 1; INSERT #failures VALUES (N'waitlisted twice'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50008 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;
EXEC dbo.usp_DropEnrollment 1, 'T1', 'Summer-2025';
IF NOT EXISTS (SELECT 1 FROM dbo.vw_Results WHERE StudentID = 2 AND CourseCode = 'T1') INSERT #failures VALUES (N'waitlist promotion');
IF EXISTS (SELECT 1 FROM dbo.Waitlist) INSERT #failures VALUES (N'waitlist cleared');

BEGIN TRY EXEC dbo.usp_DropEnrollment 1, 'CS101', 'Fall-2024'; INSERT #failures VALUES (N'graded drop'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50009 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;
BEGIN TRY EXEC dbo.usp_DropEnrollment 1, 'T1', 'Summer-2025'; INSERT #failures VALUES (N'drop without enrolment'); END TRY
BEGIN CATCH IF ERROR_NUMBER() <> 50007 INSERT #failures VALUES (ERROR_MESSAGE()); END CATCH;

IF NOT EXISTS (SELECT 1 FROM dbo.vw_AcademicStanding WHERE StudentID = 1 AND Standing = 'Dean''s list')
    INSERT #failures VALUES (N'academic standing');

IF @@TRANCOUNT <> 0 INSERT #failures VALUES (N'a transaction was left open');

IF EXISTS (SELECT 1 FROM #failures)
BEGIN
    SELECT Name AS FailedCheck FROM #failures;
    THROW 51000, 'Tests failed.', 1;
END;
PRINT 'All tests passed';
GO
