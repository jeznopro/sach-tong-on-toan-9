const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const db = require('./database/db');
const { apiLimiter } = require('./middlewares/rateLimit');
const { authenticate, requireTeacher } = require('./middlewares/auth');
const errorHandler = require('./middlewares/errorHandler');

const authRoutes = require('./routes/authRoutes');
const bookRoutes = require('./routes/bookRoutes');
const aiRoutes = require('./routes/aiRoutes');

const app = express();
const PORT = process.env.PORT || 3001;

app.set('trust proxy', 1);

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cookieParser());

// Đảm bảo kết nối CSDL Turso đã sẵn sàng trước mọi request API
app.use(async (req, res, next) => {
  if (req.path.startsWith('/api')) {
    try {
      await db.ready();
    } catch (err) {
      return next(err);
    }
  }
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'sach-tong-on-toan-9',
    dbMode: db.isRemote ? 'turso' : 'local-sqlite',
    platform: process.env.VERCEL ? 'vercel' : 'node'
  });
});

app.use('/api', apiLimiter);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/book', bookRoutes);
app.use('/api/ai', aiRoutes);

// Danh sách lớp học cho bộ lọc trang Chấm bài Sách của Giáo viên
app.get('/api/classes', authenticate, requireTeacher, async (req, res, next) => {
  try {
    const classes = await db.prepare(`
      SELECT c.*, COUNT(cm.student_id) AS student_count
      FROM classes c
      LEFT JOIN class_members cm ON c.id = cm.class_id
      GROUP BY c.id
      ORDER BY c.name ASC
    `).all();
    return res.json({ success: true, classes });
  } catch (err) {
    next(err);
  }
});

// Phục vụ tệp tĩnh Frontend
app.use(express.static(path.join(__dirname, '../public')));

// Trang chính -> mở thẳng Sách Tổng Ôn Toán 9 – Tập 1 & Tập 2
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/book/index.html'));
});

app.get('/book', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/book/index.html'));
});

app.get('/teacher', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/teacher/book-submissions.html'));
});

app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/login.html'));
});

app.use(errorHandler);

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`📚 SÁCH TỔNG ÔN TOÁN 9 – TẬP 1 & TẬP 2 đang chạy tại http://localhost:${PORT}`);
  });
}

module.exports = app;
