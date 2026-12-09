const express = require('express');
const router = express.Router();
const bookController = require('../controllers/bookController');
const { authenticate, requireTeacher } = require('../middlewares/auth');

// Lấy toàn bộ tiến độ sách của người dùng đang đăng nhập
router.get('/progress', authenticate, bookController.getProgress);

// Lưu / cập nhật tiến độ làm bài 1 bài tập trong sách
router.put('/progress/:exerciseId', authenticate, bookController.saveExerciseProgress);

// Học sinh nộp bài 1 đoạn/bài trong sách -> tự chấm khách quan + lưu bài giải về GV
router.post('/submit/:exerciseId', authenticate, bookController.submitExercise);

// Học sinh lấy kết quả các bài đã nộp trong sách (đã ẩn lời giải chi tiết)
router.get('/submissions/me', authenticate, bookController.getMySubmissions);

// [CHỈ GIÁO VIÊN] Danh sách & chi tiết bài nộp sách của học sinh + Kho đáp án chi tiết
router.get('/teacher/submissions', authenticate, requireTeacher, bookController.getTeacherBookSubmissions);
router.get('/teacher/submissions/:id', authenticate, requireTeacher, bookController.getTeacherBookSubmissionDetail);
router.put('/teacher/submissions/:id/review', authenticate, requireTeacher, bookController.reviewTeacherBookSubmission);
router.get('/teacher/answers/:chapterIdx', authenticate, requireTeacher, bookController.getTeacherChapterAnswers);
router.put('/teacher/answers/:questionId', authenticate, requireTeacher, bookController.updateTeacherAnswerOverride);
router.post('/teacher/import-draft', authenticate, requireTeacher, bookController.createTeacherImportDraft);
router.get('/teacher/import-draft/:draftId', authenticate, requireTeacher, bookController.getTeacherImportDraft);

module.exports = router;
