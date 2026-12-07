/**
 * Pure-CJS HTML Sanitizer (không phụ thuộc ESM / htmlparser2 v10 để chạy ổn định trên Vercel Node 24/26)
 * Chống XSS (loại bỏ script, iframe, event handlers, javascript: URI) đồng thời giữ nguyên công thức KaTeX và ảnh bài làm.
 */

const ALLOWED_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr',
  'b', 'i', 'strong', 'em', 'u', 's', 'strike',
  'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'span', 'div', 'img', 'sub', 'sup'
]);

const GLOBAL_ALLOWED_ATTRS = new Set(['style', 'class', 'id']);
const TAG_ALLOWED_ATTRS = {
  img: new Set(['src', 'alt', 'title', 'width', 'height', 'loading']),
  td: new Set(['colspan', 'rowspan', 'align']),
  th: new Set(['colspan', 'rowspan', 'align']),
  ol: new Set(['type', 'start'])
};

const DANGEROUS_BLOCK_RE = /<(script|style|iframe|object|embed|applet|svg|math|form|textarea|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function isSafeUrl(url) {
  const cleaned = String(url || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!cleaned) return false;
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) return true;
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) return true;
  if (cleaned.startsWith('data:image/')) return true;
  return false;
}

function sanitizeStyle(styleVal) {
  const safe = String(styleVal || '')
    .replace(/expression\s*\(/gi, '')
    .replace(/url\s*\(/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/behavior\s*:/gi, '')
    .replace(/@import/gi, '')
    .trim();
  return safe;
}

function escapeAttr(val) {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeHtmlString(input, { stripAllTags = false } = {}) {
  if (!input || typeof input !== 'string') return '';

  let html = input
    .replace(COMMENT_RE, '')
    .replace(DANGEROUS_BLOCK_RE, '');

  if (stripAllTags) {
    return html.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g, '').trim();
  }

  // Chỉ khớp thẻ HTML thực sự (bắt đầu bằng chữ cái sau '<' hoặc '</'), giữ nguyên phép so sánh toán học như $x < 5$
  html = html.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*?)?(\/?)>/g, (match, closing, rawTag, rawAttrs, selfClose) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      return '';
    }
    if (closing) {
      return `</${tag}>`;
    }

    const cleanAttrs = [];
    if (rawAttrs && rawAttrs.trim()) {
      const tagSpecific = TAG_ALLOWED_ATTRS[tag];
      let m;
      ATTR_RE.lastIndex = 0;
      while ((m = ATTR_RE.exec(rawAttrs)) !== null) {
        const attrName = m[1].toLowerCase();
        const attrVal = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));

        // Chặn mọi event handler on* (onclick, onerror, onload...)
        if (attrName.startsWith('on')) continue;

        const isAllowed =
          GLOBAL_ALLOWED_ATTRS.has(attrName) ||
          attrName.startsWith('data-') ||
          (tagSpecific && tagSpecific.has(attrName));

        if (!isAllowed) continue;

        if (attrName === 'src') {
          if (!isSafeUrl(attrVal)) continue;
          cleanAttrs.push(`src="${escapeAttr(attrVal.trim())}"`);
        } else if (attrName === 'style') {
          const safeStyle = sanitizeStyle(attrVal);
          if (safeStyle) cleanAttrs.push(`style="${escapeAttr(safeStyle)}"`);
        } else {
          cleanAttrs.push(`${attrName}="${escapeAttr(attrVal)}"`);
        }
      }
    }

    const attrStr = cleanAttrs.length > 0 ? ' ' + cleanAttrs.join(' ') : '';
    const isVoid = tag === 'br' || tag === 'hr' || tag === 'img';
    return `<${tag}${attrStr}${isVoid && selfClose ? ' /' : ''}>`;
  });

  return html;
}

/**
 * Làm sạch chuỗi HTML nhằm chống XSS
 * Tự động nhận diện chuỗi JSON (mảng câu hỏi hoặc đối tượng bài làm) để làm sạch
 * từng phần tử con bên trong mà không làm hỏng cấu trúc cú pháp JSON.
 * @param {string} dirtyHtml
 * @returns {string}
 */
function cleanHtml(dirtyHtml) {
  if (!dirtyHtml || typeof dirtyHtml !== 'string') return '';
  const trimmed = dirtyHtml.trim();

  // 1. Nếu là chuỗi JSON mảng câu hỏi đề thi: [{"id": 1, "title": "...", "content": "..."}]
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const cleanedArr = parsed.map(item => {
          if (item && typeof item === 'object') {
            const newItem = { ...item };
            if (typeof newItem.title === 'string') {
              newItem.title = sanitizeHtmlString(newItem.title, { stripAllTags: true });
            }
            if (typeof newItem.content === 'string') {
              newItem.content = sanitizeHtmlString(newItem.content);
            }
            return newItem;
          }
          return item;
        });
        return JSON.stringify(cleanedArr);
      }
    } catch (e) {
      // Không phải JSON -> tiếp tục xử lý thông thường
    }
  }

  // 2. Nếu là chuỗi JSON đối tượng (ví dụ bài làm tự luận của học sinh: {"answers": {...}})
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        if (parsed.answers && typeof parsed.answers === 'object') {
          const cleanedAnswers = {};
          for (const [k, v] of Object.entries(parsed.answers)) {
            cleanedAnswers[k] = typeof v === 'string' ? sanitizeHtmlString(v) : v;
          }
          parsed.answers = cleanedAnswers;
          return JSON.stringify(parsed);
        }
      }
    } catch (e) {
      // Tiếp tục xử lý thông thường
    }
  }

  // 3. Chuỗi HTML thông thường
  return sanitizeHtmlString(dirtyHtml);
}

/**
 * Middleware tự động làm sạch trường content / description trong req.body
 */
function sanitizeRequestBody(req, res, next) {
  if (req.body) {
    if (typeof req.body.content === 'string') {
      req.body.content = cleanHtml(req.body.content);
    }
    if (typeof req.body.description === 'string') {
      req.body.description = cleanHtml(req.body.description);
    }
    if (typeof req.body.feedback === 'string') {
      req.body.feedback = cleanHtml(req.body.feedback);
    }
    if (typeof req.body.custom_content === 'string') {
      req.body.custom_content = cleanHtml(req.body.custom_content);
    }
  }
  next();
}

module.exports = {
  cleanHtml,
  sanitizeRequestBody
};
