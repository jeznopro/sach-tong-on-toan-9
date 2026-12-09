const crypto = require('crypto');
const db = require('../database/db');
const bookAnswerService = require('../services/bookAnswerService');

let draftTableReady = false;
async function ensureImportDraftTable() {
  if (draftTableReady) return;
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS book_import_drafts (
      id TEXT PRIMARY KEY,
      teacher_id INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
  draftTableReady = true;
}

function formatStudentSubmissionRow(r) {
  let grading = {};
  try { grading = JSON.parse(r.grading_json || '{}'); } catch (e) {}
  return {
    id: r.id,
    exerciseId: r.exercise_id,
    chapterIdx: r.chapter_idx,
    exerciseTitle: r.exercise_title,
    autoTotal: r.auto_total || 0,
    autoCorrect: r.auto_correct || 0,
    essayCount: r.essay_count || 0,
    essayAnswered: r.essay_answered || 0,
    grading,
    teacherScore: r.teacher_score,
    teacherFeedback: r.teacher_feedback,
    teacherReviewedAt: r.teacher_reviewed_at,
    submittedAt: r.submitted_at,
    updatedAt: r.updated_at
  };
}

/**
 * Lấy toàn bộ tiến độ làm bài trên Sách Tổng Ôn của người dùng hiện tại
 */
async function getProgress(req, res, next) {
  try {
    const bookId = (req.query.bookId || 'toan9_tap1').trim();
    const rows = await db.prepare(`
      SELECT exercise_id, answers_json, completed_json, flagged_json, status, updated_at
      FROM book_progress
      WHERE user_id = ? AND book_id = ?
    `).all(req.user.id, bookId);

    const progress = {};
    for (const r of rows) {
      let answers = {};
      let completed = [];
      let flagged = [];
      try { answers = JSON.parse(r.answers_json || '{}'); } catch (e) {}
      try { completed = JSON.parse(r.completed_json || '[]'); } catch (e) {}
      try { flagged = JSON.parse(r.flagged_json || '[]'); } catch (e) {}
      progress[r.exercise_id] = {
        answers,
        completed,
        flagged,
        status: r.status || 'in_progress',
        updated_at: r.updated_at
      };
    }

    return res.json({
      success: true,
      bookId,
      progress
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Lưu / cập nhật tiến độ làm bài của 1 bài tập trong Sách Tổng Ôn
 */
async function saveExerciseProgress(req, res, next) {
  try {
    const exerciseId = (req.params.exerciseId || '').trim();
    if (!exerciseId || exerciseId.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Mã bài tập trong sách không hợp lệ.'
      });
    }

    const bookId = (req.body.bookId || 'toan9_tap1').trim();
    const answers = req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const completed = Array.isArray(req.body.completed) ? req.body.completed : [];
    const flagged = Array.isArray(req.body.flagged) ? req.body.flagged : [];
    const status = ['in_progress', 'completed'].includes(req.body.status) ? req.body.status : 'in_progress';
    const updatedAt = req.body.updated_at || new Date().toISOString();

    await db.prepare(`
      INSERT INTO book_progress (user_id, book_id, exercise_id, answers_json, completed_json, flagged_json, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, book_id, exercise_id)
      DO UPDATE SET
        answers_json = excluded.answers_json,
        completed_json = excluded.completed_json,
        flagged_json = excluded.flagged_json,
        status = excluded.status,
        updated_at = excluded.updated_at
    `).run(
      req.user.id,
      bookId,
      exerciseId,
      JSON.stringify(answers),
      JSON.stringify(completed),
      JSON.stringify(flagged),
      status,
      updatedAt
    );

    return res.json({
      success: true,
      exerciseId,
      updated_at: updatedAt
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Học sinh nộp bài của 1 bài/đoạn trong Sách Tổng Ôn:
 * - Tự chấm các câu trắc nghiệm / Đúng-Sai / Điền số (trả đúng/sai + đáp án đối chiếu, KHÔNG lộ lời giải chi tiết).
 * - Lưu toàn bộ bài làm chi tiết (văn bản + ảnh) vào book_submissions để Giáo viên xem.
 */
async function submitExercise(req, res, next) {
  try {
    const exerciseId = (req.params.exerciseId || '').trim();
    if (!exerciseId || exerciseId.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Mã bài tập trong sách không hợp lệ.'
      });
    }

    const found = bookAnswerService.findExerciseById(exerciseId);
    if (!found || !found.exercise) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài tập này trong sách.'
      });
    }

    const bookId = (req.body.bookId || 'toan9_tap1').trim();
    const answers = req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const completed = Array.isArray(req.body.completed) ? req.body.completed : [];
    const flagged = Array.isArray(req.body.flagged) ? req.body.flagged : [];
    const nowIso = new Date().toISOString();

    // 1. Đồng bộ luôn vào book_progress để giữ nguyên tiến độ
    await db.prepare(`
      INSERT INTO book_progress (user_id, book_id, exercise_id, answers_json, completed_json, flagged_json, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)
      ON CONFLICT(user_id, book_id, exercise_id)
      DO UPDATE SET
        answers_json = excluded.answers_json,
        completed_json = excluded.completed_json,
        flagged_json = excluded.flagged_json,
        status = 'completed',
        updated_at = excluded.updated_at
    `).run(
      req.user.id,
      bookId,
      exerciseId,
      JSON.stringify(answers),
      JSON.stringify(completed),
      JSON.stringify(flagged),
      nowIso
    );

    // 2. Chấm tự động các câu khách quan (KHÔNG bao giờ đưa solution vào studentGrading)
    const {
      studentGrading,
      autoTotal,
      autoCorrect,
      essayCount,
      essayAnswered
    } = await bookAnswerService.gradeExerciseSubmission(found.exercise, answers, bookId);

    const exerciseTitle = `${found.topicTitle} — ${found.exercise.title || found.exercise.banner || exerciseId}`;

    // 3. Lưu vào book_submissions
    await db.prepare(`
      INSERT INTO book_submissions (
        user_id, book_id, exercise_id, chapter_idx, exercise_title,
        answers_json, grading_json, auto_total, auto_correct, essay_count, essay_answered,
        submitted_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, book_id, exercise_id)
      DO UPDATE SET
        chapter_idx = excluded.chapter_idx,
        exercise_title = excluded.exercise_title,
        answers_json = excluded.answers_json,
        grading_json = excluded.grading_json,
        auto_total = excluded.auto_total,
        auto_correct = excluded.auto_correct,
        essay_count = excluded.essay_count,
        essay_answered = excluded.essay_answered,
        submitted_at = excluded.submitted_at,
        updated_at = excluded.updated_at
    `).run(
      req.user.id,
      bookId,
      exerciseId,
      found.chapterIdx,
      exerciseTitle,
      JSON.stringify(answers),
      JSON.stringify(studentGrading),
      autoTotal,
      autoCorrect,
      essayCount,
      essayAnswered,
      nowIso,
      nowIso
    );

    const row = await db.prepare(`
      SELECT * FROM book_submissions
      WHERE user_id = ? AND book_id = ? AND exercise_id = ?
    `).get(req.user.id, bookId, exerciseId);

    return res.json({
      success: true,
      message: 'Đã nộp bài thành công! Kết quả tự chấm đã hiển thị và bài giải chi tiết đã gửi về Giáo viên.',
      submission: formatStudentSubmissionRow(row)
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Học sinh lấy danh sách bài đã nộp trong sách của chính mình (đã loại bỏ lời giải chi tiết)
 */
async function getMySubmissions(req, res, next) {
  try {
    const bookId = (req.query.bookId || 'toan9_tap1').trim();
    const rows = await db.prepare(`
      SELECT * FROM book_submissions
      WHERE user_id = ? AND book_id = ?
    `).all(req.user.id, bookId);

    const submissions = {};
    for (const r of rows) {
      submissions[r.exercise_id] = formatStudentSubmissionRow(r);
    }

    return res.json({
      success: true,
      bookId,
      submissions
    });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Lấy danh sách bài nộp Sách Tổng Ôn của tất cả học sinh
 */
async function getTeacherBookSubmissions(req, res, next) {
  try {
    const bookId = (req.query.bookId || 'toan9_tap1').trim();
    const chapterIdx = req.query.chapterIdx !== undefined && req.query.chapterIdx !== '' ? Number(req.query.chapterIdx) : null;
    const classId = req.query.classId !== undefined && req.query.classId !== '' ? Number(req.query.classId) : null;
    const reviewStatus = (req.query.reviewStatus || 'all').trim(); // 'pending' | 'reviewed' | 'all'
    const searchQ = (req.query.q || '').trim().toLowerCase();

    const params = [bookId];
    let whereExtra = '';

    if (chapterIdx !== null && !Number.isNaN(chapterIdx)) {
      whereExtra += ' AND bs.chapter_idx = ?';
      params.push(chapterIdx);
    }
    if (reviewStatus === 'pending') {
      whereExtra += ' AND bs.teacher_reviewed_at IS NULL';
    } else if (reviewStatus === 'reviewed') {
      whereExtra += ' AND bs.teacher_reviewed_at IS NOT NULL';
    }
    if (classId !== null && !Number.isNaN(classId)) {
      whereExtra += ' AND EXISTS (SELECT 1 FROM class_members cm2 WHERE cm2.student_id = bs.user_id AND cm2.class_id = ?)';
      params.push(classId);
    }

    const rows = await db.prepare(`
      SELECT
        bs.id, bs.user_id, bs.book_id, bs.exercise_id, bs.chapter_idx, bs.exercise_title,
        bs.auto_total, bs.auto_correct, bs.essay_count, bs.essay_answered,
        bs.teacher_score, bs.teacher_feedback, bs.teacher_reviewed_at,
        bs.submitted_at, bs.updated_at, bs.answers_json,
        u.full_name AS student_name, u.username AS student_username, u.role AS student_role,
        GROUP_CONCAT(DISTINCT c.name) AS class_names
      FROM book_submissions bs
      JOIN users u ON u.id = bs.user_id
      LEFT JOIN class_members cm ON cm.student_id = u.id
      LEFT JOIN classes c ON c.id = cm.class_id
      WHERE bs.book_id = ? ${whereExtra}
      GROUP BY bs.id
      ORDER BY bs.submitted_at DESC
    `).all(...params);

    const items = [];
    for (const r of rows) {
      if (searchQ) {
        const hay = `${r.student_name || ''} ${r.student_username || ''} ${r.exercise_title || ''} ${r.class_names || ''}`.toLowerCase();
        if (!hay.includes(searchQ)) continue;
      }

      let imageCount = 0;
      let textAnsweredCount = 0;
      try {
        const parsedAns = JSON.parse(r.answers_json || '{}');
        for (const qAns of Object.values(parsedAns)) {
          if (qAns && typeof qAns === 'object') {
            if (Array.isArray(qAns.images)) imageCount += qAns.images.length;
            if (String(qAns.essay || '').trim()) textAnsweredCount += 1;
          }
        }
      } catch (e) {}

      items.push({
        id: r.id,
        userId: r.user_id,
        studentName: r.student_name,
        studentUsername: r.student_username,
        studentRole: r.student_role,
        classNames: r.class_names || 'Chưa phân lớp',
        exerciseId: r.exercise_id,
        chapterIdx: r.chapter_idx,
        exerciseTitle: r.exercise_title,
        autoTotal: r.auto_total || 0,
        autoCorrect: r.auto_correct || 0,
        essayCount: r.essay_count || 0,
        essayAnswered: r.essay_answered || 0,
        imageCount,
        textAnsweredCount,
        teacherScore: r.teacher_score,
        teacherFeedback: r.teacher_feedback,
        teacherReviewedAt: r.teacher_reviewed_at,
        submittedAt: r.submitted_at,
        updatedAt: r.updated_at
      });
    }

    return res.json({
      success: true,
      submissions: items
    });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Xem chi tiết 1 bài nộp Sách Tổng Ôn (bao gồm bài tự luận + ảnh học sinh + đáp án & lời giải chuẩn)
 */
async function getTeacherBookSubmissionDetail(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID bài nộp không hợp lệ.' });
    }

    const row = await db.prepare(`
      SELECT
        bs.*,
        u.full_name AS student_name, u.username AS student_username,
        GROUP_CONCAT(DISTINCT c.name) AS class_names
      FROM book_submissions bs
      JOIN users u ON u.id = bs.user_id
      LEFT JOIN class_members cm ON cm.student_id = u.id
      LEFT JOIN classes c ON c.id = cm.class_id
      WHERE bs.id = ?
      GROUP BY bs.id
    `).get(id);

    if (!row) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp.' });
    }

    let answers = {};
    let grading = {};
    try { answers = JSON.parse(row.answers_json || '{}'); } catch (e) {}
    try { grading = JSON.parse(row.grading_json || '{}'); } catch (e) {}

    const found = bookAnswerService.findExerciseById(row.exercise_id);
    const exercise = found ? found.exercise : null;
    const chAnswers = await bookAnswerService.loadChapterAnswers(row.chapter_idx, row.book_id);

    const officialAnswers = {};
    if (exercise && Array.isArray(exercise.questions)) {
      for (const q of exercise.questions) {
        if (chAnswers[q.id]) {
          officialAnswers[q.id] = chAnswers[q.id];
        }
      }
    }

    return res.json({
      success: true,
      submission: {
        id: row.id,
        userId: row.user_id,
        studentName: row.student_name,
        studentUsername: row.student_username,
        classNames: row.class_names || 'Chưa phân lớp',
        bookId: row.book_id,
        exerciseId: row.exercise_id,
        chapterIdx: row.chapter_idx,
        exerciseTitle: row.exercise_title,
        autoTotal: row.auto_total,
        autoCorrect: row.auto_correct,
        essayCount: row.essay_count,
        essayAnswered: row.essay_answered,
        answers,
        grading,
        teacherScore: row.teacher_score,
        teacherFeedback: row.teacher_feedback,
        teacherReviewedAt: row.teacher_reviewed_at,
        submittedAt: row.submitted_at
      },
      exercise,
      officialAnswers
    });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Lưu điểm / nhận xét cho bài nộp Sách Tổng Ôn của học sinh
 */
async function reviewTeacherBookSubmission(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID bài nộp không hợp lệ.' });
    }

    const existing = await db.prepare('SELECT id FROM book_submissions WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài nộp.' });
    }

    let teacherScore = null;
    if (req.body.teacherScore !== undefined && req.body.teacherScore !== null && req.body.teacherScore !== '') {
      const parsed = Number(req.body.teacherScore);
      if (Number.isNaN(parsed) || parsed < 0 || parsed > 10) {
        return res.status(400).json({ success: false, message: 'Điểm nhận xét phải từ 0 đến 10.' });
      }
      teacherScore = parsed;
    }
    const teacherFeedback = String(req.body.teacherFeedback || '').trim();
    const nowIso = new Date().toISOString();

    await db.prepare(`
      UPDATE book_submissions
      SET teacher_score = ?, teacher_feedback = ?, teacher_id = ?, teacher_reviewed_at = ?
      WHERE id = ?
    `).run(teacherScore, teacherFeedback, req.user.id, nowIso, id);

    return res.json({
      success: true,
      message: 'Đã lưu nhận xét cho học sinh!',
      review: {
        teacherScore,
        teacherFeedback,
        teacherReviewedAt: nowIso
      }
    });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Lấy toàn bộ đáp án & lời giải chi tiết của 1 chương (Chỉ Giáo viên!)
 */
async function getTeacherChapterAnswers(req, res, next) {
  try {
    const chapterIdx = Number(req.params.chapterIdx);
    if (Number.isNaN(chapterIdx) || chapterIdx < 0 || chapterIdx > 20) {
      return res.status(400).json({ success: false, message: 'Chỉ số chương không hợp lệ.' });
    }
    const bookId = (req.query.bookId || 'toan9_tap1').trim();
    const answers = await bookAnswerService.loadChapterAnswers(chapterIdx, bookId);
    return res.json({
      success: true,
      chapterIdx,
      answers
    });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Chỉnh sửa / ghi đè đáp án & lời giải của 1 câu hỏi trong sách
 */
async function updateTeacherAnswerOverride(req, res, next) {
  try {
    const questionId = (req.params.questionId || '').trim();
    if (!questionId || questionId.length > 100) {
      return res.status(400).json({ success: false, message: 'Mã câu hỏi không hợp lệ.' });
    }
    const bookId = (req.body.bookId || 'toan9_tap1').trim();
    const updated = await bookAnswerService.saveAnswerOverride(
      bookId,
      questionId,
      {
        correctAnswer: req.body.correctAnswer,
        shortAnswer: req.body.shortAnswer,
        solution: req.body.solution
      },
      req.user.id
    );

    return res.json({
      success: true,
      message: 'Đã cập nhật đáp án và lời giải chuẩn.',
      questionId,
      answer: updated
    });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Lưu nháp đề từ Sách Tổng Ôn vào Turso DB để chuyển sang Web Soạn Đề (liên thông 2 tên miền)
 */
async function createTeacherImportDraft(req, res, next) {
  try {
    await ensureImportDraftTable();
    const { title, questions } = req.body || {};
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, message: 'Danh sách câu hỏi trống.' });
    }
    const id = crypto.randomBytes(16).toString('hex');
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    try { await db.prepare('DELETE FROM book_import_drafts WHERE expires_at < ?').run(nowIso); } catch (e) {}
    await db.prepare(`
      INSERT INTO book_import_drafts (id, teacher_id, payload_json, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(id, req.user.id, JSON.stringify({ title: String(title || ''), questions }), expiresIso);
    return res.json({ success: true, draftId: id });
  } catch (error) {
    next(error);
  }
}

/**
 * [Giáo viên] Nhận lại nháp đề từ Sách Tổng Ôn (1 lần dùng)
 */
async function getTeacherImportDraft(req, res, next) {
  try {
    await ensureImportDraftTable();
    const id = String(req.params.draftId || '').trim();
    if (!id) return res.status(400).json({ success: false, message: 'Thiếu mã bản nháp.' });
    const nowIso = new Date().toISOString();
    const row = await db.prepare(`
      SELECT id, teacher_id, payload_json, expires_at
      FROM book_import_drafts
      WHERE id = ? AND teacher_id = ?
    `).get(id, req.user.id);
    if (!row || row.expires_at < nowIso) {
      return res.status(404).json({ success: false, message: 'Bản nháp đề từ sách đã hết hạn hoặc không tồn tại.' });
    }
    let payload = {};
    try { payload = JSON.parse(row.payload_json || '{}'); } catch (e) {}
    try { await db.prepare('DELETE FROM book_import_drafts WHERE id = ?').run(id); } catch (e) {}
    return res.json({ success: true, payload });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getProgress,
  saveExerciseProgress,
  submitExercise,
  getMySubmissions,
  getTeacherBookSubmissions,
  getTeacherBookSubmissionDetail,
  reviewTeacherBookSubmission,
  getTeacherChapterAnswers,
  updateTeacherAnswerOverride,
  createTeacherImportDraft,
  getTeacherImportDraft
};
