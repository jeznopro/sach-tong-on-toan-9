const fs = require('fs');
const path = require('path');
const db = require('../database/db');

const BOOK_DATA_DIR = path.join(__dirname, '../../public/book/data');
const BOOK_ANSWERS_DIR = path.join(__dirname, '../data/book_answers');

const fileCache = new Map();

function readJsonCached(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  const cached = fileCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.data;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  fileCache.set(filePath, { mtimeMs: stat.mtimeMs, data: parsed });
  return parsed;
}

function getManifest() {
  return readJsonCached(path.join(BOOK_DATA_DIR, 'manifest.json'));
}

function findExerciseById(exerciseId) {
  const manifest = getManifest();
  if (!manifest || !Array.isArray(manifest.chapters)) return null;

  for (const ch of manifest.chapters) {
    for (const topic of ch.topics || []) {
      for (const exMeta of topic.exercises || []) {
        if (exMeta.id === exerciseId) {
          const ex = loadExerciseData(ch.chapterIdx, exerciseId);
          if (!ex) return null;
          return {
            exercise: ex,
            chapterIdx: ch.chapterIdx,
            chapterTitle: ch.title,
            topicTitle: topic.title,
            meta: exMeta
          };
        }
      }
    }
  }
  return null;
}

function loadExerciseData(chapterIdx, exerciseId) {
  const chFile = path.join(BOOK_DATA_DIR, `ch${Number(chapterIdx)}.json`);
  const chData = readJsonCached(chFile);
  if (!chData || !chData.exercises) return null;
  return chData.exercises[exerciseId] || null;
}

function loadChapterData(chapterIdx) {
  const chFile = path.join(BOOK_DATA_DIR, `ch${Number(chapterIdx)}.json`);
  return readJsonCached(chFile);
}

/**
 * Nạp đáp án + lời giải chi tiết của 1 chương (bao gồm override do Giáo viên chỉnh sửa).
 * CHÚ Ý: Không bao giờ trả nguyên object này cho học sinh!
 */
async function loadChapterAnswers(chapterIdx, bookId = 'toan9_tap1') {
  const ansFile = path.join(BOOK_ANSWERS_DIR, `ch${Number(chapterIdx)}.json`);
  const altFile = path.join(BOOK_ANSWERS_DIR, `ch${Number(chapterIdx)}_answers.json`);
  let baseData = readJsonCached(altFile) || readJsonCached(ansFile) || {};

  // Hỗ trợ cả cấu trúc { answers: {...} } hoặc { qId: {...} }
  const answersMap = (baseData.answers && typeof baseData.answers === 'object')
    ? { ...baseData.answers }
    : { ...baseData };

  // Nạp override từ SQLite book_answer_overrides (chỉ giữ câu thuộc chương này hoặc trùng key)
  try {
    const chPrefix = `ex_${Number(chapterIdx)}_`;
    const rows = await db.prepare(`
      SELECT question_id, correct_answer_json, short_answer, solution, updated_at
      FROM book_answer_overrides
      WHERE book_id = ? AND question_id LIKE ?
    `).all(bookId, `${chPrefix}%`);

    for (const row of rows) {
      const existing = answersMap[row.question_id] || {};
      let parsedCorrect = existing.correctAnswer;
      if (row.correct_answer_json !== null && row.correct_answer_json !== undefined && row.correct_answer_json !== '') {
        try {
          parsedCorrect = JSON.parse(row.correct_answer_json);
        } catch (e) {
          parsedCorrect = row.correct_answer_json;
        }
      }
      answersMap[row.question_id] = {
        ...existing,
        correctAnswer: parsedCorrect,
        shortAnswer: row.short_answer !== null && row.short_answer !== undefined ? row.short_answer : existing.shortAnswer,
        solution: row.solution !== null && row.solution !== undefined ? row.solution : existing.solution,
        overridden: true,
        updated_at: row.updated_at
      };
    }
  } catch (e) {
    // Bảng có thể chưa tồn tại lúc boot ban đầu
  }

  return answersMap;
}

/**
 * Chuẩn hóa chuỗi đáp số điền khuyết để so sánh linh hoạt
 */
function normalizeFillAnswer(val) {
  if (val === null || val === undefined) return { text: '', num: null };
  let s = String(val).trim();
  if (!s) return { text: '', num: null };

  // Bỏ $ bao ngoài và lệnh khoảng trắng KaTeX
  s = s.replace(/\$/g, '');
  s = s.replace(/\\left|\\right|\\,|\\;|\\:|\\!/g, '');
  s = s.replace(/\\text\{([^}]*)\}/g, '$1');
  // Chuyển \frac{a}{b} hoặc \dfrac{a}{b} -> a/b
  s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
  // Ký hiệu trừ Unicode -> dấu -
  s = s.replace(/[−–—]/g, '-');
  // Độ: ^\circ, \circ, °
  s = s.replace(/\^?\\circ|°/g, '');
  // Bỏ đơn vị tiếng Việt thường gặp ở cuối
  s = s.replace(/\s*(nghìn\s*đồng|triệu\s*đồng|học\s*sinh|sản\s*phẩm|km\/h|m\/s|cm²|cm2|m²|m2|cm|dm|mm|km|m|độ|giờ|phút|giây|người|đồng|cây|xe|bộ|tấn|tạ|yến|kg|g|lít|ml|%)\s*$/gi, '');
  // Thay dấu phẩy thập phân thành dấu chấm nếu dạng số (vd: 1,5 -> 1.5), giữ nguyên dấu ; nếu nhiều nghiệm
  s = s.replace(/(\d),(\d)/g, '$1.$2');
  s = s.replace(/\s+/g, '').toLowerCase();

  let num = null;
  // Thử parse số thập phân thuần hoặc phân số đơn giản a/b
  const plainNumMatch = s.match(/^[+-]?\d+(?:\.\d+)?$/);
  if (plainNumMatch) {
    const parsed = parseFloat(s);
    if (Number.isFinite(parsed)) num = parsed;
  } else {
    const fracMatch = s.match(/^\(?([+-]?\d+(?:\.\d+)?)\)?\/?\(?([+-]?\d+(?:\.\d+)?)\)?$/);
    if (fracMatch && s.includes('/')) {
      const n = parseFloat(fracMatch[1]);
      const d = parseFloat(fracMatch[2]);
      if (Number.isFinite(n) && Number.isFinite(d) && d !== 0) {
        num = n / d;
      }
    }
  }

  return { text: s, num };
}

function isFillMatch(studentVal, candidates) {
  const normStu = normalizeFillAnswer(studentVal);
  if (!normStu.text) return false;

  for (const cand of candidates) {
    if (cand === null || cand === undefined) continue;
    const normCand = normalizeFillAnswer(cand);
    if (!normCand.text) continue;
    if (normStu.text === normCand.text) return true;
    // Bỏ ngoặc đơn dư quanh phân số: (-2)/(3) vs -2/3
    const stripParens = (t) => t.replace(/[()]/g, '');
    if (stripParens(normStu.text) === stripParens(normCand.text)) return true;
    if (normStu.num !== null && normCand.num !== null) {
      if (Math.abs(normStu.num - normCand.num) <= 1e-2) return true;
    }
  }
  return false;
}

function normalizeChecklistVal(v) {
  const s = String(v || '').trim().toUpperCase();
  if (s === 'Đ' || s === 'D' || s === 'T' || s === 'TRUE' || s === '1') return 'Đ';
  if (s === 'S' || s === 'F' || s === 'FALSE' || s === '0') return 'S';
  return '';
}

function normalizeTfVal(v) {
  const s = String(v || '').trim().toUpperCase();
  if (s === 'T' || s === 'Đ' || s === 'D' || s === 'TRUE') return 'T';
  if (s === 'F' || s === 'S' || s === 'FALSE') return 'F';
  return '';
}

/**
 * Chấm tự động bài nộp 1 phần sách của học sinh.
 * Trả về studentGrading ĐÃ LÀM SẠCH (TUYỆT ĐỐI KHÔNG chứa solution hay đáp án tự luận).
 */
async function gradeExerciseSubmission(exercise, studentAnswers = {}, bookId = 'toan9_tap1') {
  const chAnswers = await loadChapterAnswers(exercise.chapterIdx, bookId);
  const studentGrading = {};
  let autoTotal = 0;
  let autoCorrect = 0;
  let essayCount = 0;
  let essayAnswered = 0;

  const questions = Array.isArray(exercise.questions) ? exercise.questions : [];

  for (const q of questions) {
    const qAns = (studentAnswers && studentAnswers[q.id]) || {};
    const official = chAnswers[q.id] || null;
    const qType = q.type || 'essay';

    if (qType === 'mcq') {
      autoTotal += 1;
      const stuChoice = String(qAns.choice || '').trim().toUpperCase();
      const correctChoice = official && official.correctAnswer
        ? String(official.correctAnswer).trim().toUpperCase()
        : null;
      const isCorrect = Boolean(correctChoice && stuChoice && stuChoice === correctChoice);
      if (isCorrect) autoCorrect += 1;

      studentGrading[q.id] = {
        type: 'mcq',
        isCorrect: correctChoice ? isCorrect : null,
        correctAnswer: correctChoice,
        shortAnswer: (official && official.shortAnswer) || correctChoice || '',
        studentAnswer: stuChoice || null
      };
    } else if (qType === 'tf') {
      autoTotal += 1;
      const rows = Array.isArray(q.tfRows) ? q.tfRows : [];
      const officialMap = (official && typeof official.correctAnswer === 'object' && official.correctAnswer) || {};
      const stuTf = (qAns.tf && typeof qAns.tf === 'object') ? qAns.tf : {};

      const itemResults = {};
      let itemCorrect = 0;
      const itemTotal = rows.length;
      let hasAllOfficial = itemTotal > 0;

      for (const r of rows) {
        const exp = normalizeTfVal(officialMap[r.key]);
        const got = normalizeTfVal(stuTf[r.key]);
        if (!exp) hasAllOfficial = false;
        const ok = Boolean(exp && got && exp === got);
        if (ok) itemCorrect += 1;
        itemResults[r.key] = {
          student: got || null,
          correct: exp || null,
          isCorrect: exp ? ok : null
        };
      }

      const isCorrect = hasAllOfficial ? (itemCorrect === itemTotal) : null;
      if (isCorrect === true) autoCorrect += 1;

      studentGrading[q.id] = {
        type: 'tf',
        isCorrect,
        correctAnswer: officialMap,
        shortAnswer: (official && official.shortAnswer) || '',
        itemResults,
        itemCorrect,
        itemTotal
      };
    } else if (qType === 'checklist') {
      autoTotal += 1;
      const items = Array.isArray(q.checklistItems) ? q.checklistItems : [];
      const officialMap = (official && typeof official.correctAnswer === 'object' && official.correctAnswer) || {};
      const stuChk = (qAns.checks && typeof qAns.checks === 'object') ? qAns.checks : {};

      const itemResults = {};
      let itemCorrect = 0;
      const itemTotal = items.length;
      let hasAllOfficial = itemTotal > 0;

      for (const it of items) {
        const exp = normalizeChecklistVal(officialMap[it.key]);
        const got = normalizeChecklistVal(stuChk[it.key]);
        if (!exp) hasAllOfficial = false;
        const ok = Boolean(exp && got && exp === got);
        if (ok) itemCorrect += 1;
        itemResults[it.key] = {
          student: got || null,
          correct: exp || null,
          isCorrect: exp ? ok : null
        };
      }

      const isCorrect = hasAllOfficial ? (itemCorrect === itemTotal) : null;
      if (isCorrect === true) autoCorrect += 1;

      studentGrading[q.id] = {
        type: 'checklist',
        isCorrect,
        correctAnswer: officialMap,
        shortAnswer: (official && official.shortAnswer) || '',
        itemResults,
        itemCorrect,
        itemTotal
      };
    } else if (qType === 'fill') {
      autoTotal += 1;
      const stuFill = String(qAns.fill || '').trim();
      const candidates = [];
      if (official) {
        if (official.correctAnswer !== undefined && official.correctAnswer !== null) {
          candidates.push(official.correctAnswer);
        }
        if (Array.isArray(official.acceptedAnswers)) {
          candidates.push(...official.acceptedAnswers);
        }
      }
      const hasOfficial = candidates.some(c => String(c || '').trim() !== '');
      const isCorrect = hasOfficial ? isFillMatch(stuFill, candidates) : null;
      if (isCorrect === true) autoCorrect += 1;

      studentGrading[q.id] = {
        type: 'fill',
        isCorrect,
        correctAnswer: official ? official.correctAnswer : null,
        shortAnswer: (official && official.shortAnswer) || (official && official.correctAnswer) || '',
        studentAnswer: stuFill
      };
    } else {
      // essay: tuyệt đối KHÔNG trả shortAnswer hay solution cho học sinh
      essayCount += 1;
      const hasText = Boolean(String(qAns.essay || '').trim());
      const imageCount = Array.isArray(qAns.images) ? qAns.images.length : 0;
      const answered = hasText || imageCount > 0;
      if (answered) essayAnswered += 1;

      studentGrading[q.id] = {
        type: 'essay',
        isCorrect: null,
        answered,
        imageCount
      };
    }
  }

  return {
    studentGrading,
    autoTotal,
    autoCorrect,
    essayCount,
    essayAnswered
  };
}

async function saveAnswerOverride(bookId, questionId, { correctAnswer, shortAnswer, solution }, teacherId) {
  const serializedCorrect = (correctAnswer !== undefined && correctAnswer !== null)
    ? (typeof correctAnswer === 'string' ? JSON.stringify(correctAnswer) : JSON.stringify(correctAnswer))
    : null;

  await db.prepare(`
    INSERT INTO book_answer_overrides (book_id, question_id, correct_answer_json, short_answer, solution, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(book_id, question_id)
    DO UPDATE SET
      correct_answer_json = excluded.correct_answer_json,
      short_answer = excluded.short_answer,
      solution = excluded.solution,
      updated_by = excluded.updated_by,
      updated_at = CURRENT_TIMESTAMP
  `).run(
    bookId || 'toan9_tap1',
    questionId,
    serializedCorrect,
    shortAnswer !== undefined && shortAnswer !== null ? String(shortAnswer) : '',
    solution !== undefined && solution !== null ? String(solution) : '',
    teacherId || null
  );

  // Trả về bản ghi đã ghép
  const match = String(questionId).match(/^ex_(\d+)_/);
  if (match) {
    const chAnswers = await loadChapterAnswers(Number(match[1]), bookId || 'toan9_tap1');
    return chAnswers[questionId] || null;
  }
  return { correctAnswer, shortAnswer, solution, overridden: true };
}

module.exports = {
  getManifest,
  findExerciseById,
  loadExerciseData,
  loadChapterData,
  loadChapterAnswers,
  normalizeFillAnswer,
  gradeExerciseSubmission,
  saveAnswerOverride
};
