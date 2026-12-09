/**
 * Tiện ích dùng chung cho toàn bộ giao diện hệ thống
 */

// Định dạng thời gian hiển thị thân thiện tiếng Việt
function formatDateTime(dateStr) {
  if (!dateStr) return '—';
  let str = String(dateStr).trim();
  if (!str.includes('T') && !str.includes('Z')) {
    str = str.replace(' ', 'T') + 'Z';
  }
  const d = new Date(str);
  if (isNaN(d.getTime())) return dateStr;

  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();

  return `${hours}:${minutes} - ${day}/${month}/${year}`;
}

// Chống tấn công XSS và escape HTML an toàn cho toàn bộ ứng dụng
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Đếm số từ trong đoạn văn bản
function countWords(str) {
  if (!str) return 0;
  // Xóa các thẻ HTML nếu có
  const clean = str.replace(/<[^>]*>/g, ' ').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

// Chuyển đổi Markdown và Công thức Toán KaTeX sang HTML chuẩn hoàn chỉnh
// Xử lý triệt để lỗi hiển thị mã LaTeX thô (\[ \], \( \), $$, $) do ngắt dòng <br>
function formatMathAndMarkdown(rawText) {
  if (!rawText) return '';
  let str = String(rawText);

  const mathBlocks = [];

  // 1. Thu thập Display Math: \[ ... \] hoặc $$ ... $$
  str = str.replace(/\\\[([\s\S]*?)\\\]/g, (match, code) => {
    const id = `___MATH_BLOCK_${mathBlocks.length}___`;
    mathBlocks.push({ type: 'display', code: code.trim() });
    return id;
  });
  str = str.replace(/\$\$([\s\S]*?)\$\$/g, (match, code) => {
    const id = `___MATH_BLOCK_${mathBlocks.length}___`;
    mathBlocks.push({ type: 'display', code: code.trim() });
    return id;
  });

  // 2. Thu thập Inline Math: \( ... \) hoặc $ ... $
  str = str.replace(/\\\(([\s\S]*?)\\\)/g, (match, code) => {
    const id = `___MATH_BLOCK_${mathBlocks.length}___`;
    mathBlocks.push({ type: 'inline', code: code.trim() });
    return id;
  });
  str = str.replace(/\$([^\$\n]+?)\$/g, (match, code) => {
    const id = `___MATH_BLOCK_${mathBlocks.length}___`;
    mathBlocks.push({ type: 'inline', code: code.trim() });
    return id;
  });

  // 3. Xử lý Markdown cơ bản: hình ảnh, in đậm, nghiêng, ngắt dòng
  str = str
    .replace(/!\[(.*?)\]\((.*?)\)/g, '<img src="$2" alt="$1" style="max-width: 100%; max-height: 380px; display: block; margin: 12px auto; border-radius: 8px; border: 1px solid #cbd5e1;">')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/\n\n+/g, '<div style="height: 8px;"></div>')
    .replace(/\n/g, '<br>');

  // 4. Render Math bằng KaTeX và điền trở lại
  mathBlocks.forEach((item, index) => {
    const placeholder = `___MATH_BLOCK_${index}___`;
    let rendered = '';
    if (typeof katex !== 'undefined' && typeof katex.renderToString === 'function') {
      try {
        rendered = katex.renderToString(item.code, {
          displayMode: item.type === 'display',
          throwOnError: false
        });
        if (item.type === 'display') {
          rendered = `<div class="katex-display-block" style="margin: 8px 0; overflow-x: auto; text-align: center;">${rendered}</div>`;
        }
      } catch (e) {
        rendered = item.type === 'display' ? `$$${item.code}$$` : `$${item.code}$`;
      }
    } else {
      rendered = item.type === 'display' ? `$$${item.code}$$` : `$${item.code}$`;
    }
    str = str.replace(placeholder, rendered);
  });

  return str;
}

// Render công thức Toán học KaTeX trên toàn bộ hoặc một phần tử cụ thể
function renderMath(element = document.body) {
  if (typeof renderMathInElement === 'function') {
    renderMathInElement(element, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true }
      ],
      throwOnError: false
    });
  }
}

// Phóng to ảnh bài làm viết tay (Lightbox Viewer)
function openLightbox(imgSrc) {
  let lightbox = document.getElementById('global-lightbox');
  if (!lightbox) {
    lightbox = document.createElement('div');
    lightbox.id = 'global-lightbox';
    lightbox.className = 'image-lightbox';
    lightbox.innerHTML = `
      <button class="lightbox-close" onclick="closeLightbox()">&times;</button>
      <img id="lightbox-img" src="" alt="Ảnh bài làm phóng to" />
    `;
    document.body.appendChild(lightbox);

    lightbox.onclick = (e) => {
      if (e.target === lightbox || e.target.classList.contains('lightbox-close')) {
        closeLightbox();
      }
    };
  }

  document.getElementById('lightbox-img').src = imgSrc;
  lightbox.classList.add('active');
}

function closeLightbox() {
  const lightbox = document.getElementById('global-lightbox');
  if (lightbox) {
    lightbox.classList.remove('active');
  }
}

// Kiểm tra quyền và tải thông tin người dùng vào Navbar
async function checkAuthAndLoad(expectedRole = null) {
  try {
    const res = await apiRequest('/api/auth/me');
    const user = res.user;

    // Lưu vào localStorage để truy cập nhanh
    localStorage.setItem('user', JSON.stringify(user));

    // Kiểm tra đúng vai trò
    if (expectedRole && user.role !== expectedRole) {
      if (user.role === 'teacher') {
        window.location.href = '/teacher/index.html';
      } else {
        window.location.href = '/student/index.html';
      }
      return null;
    }

    // Hiển thị thông tin lên Navbar
    const userNameEl = document.querySelector('.user-name');
    const userRoleEl = document.querySelector('.user-role');
    const userAvatarEl = document.querySelector('.user-avatar');

    if (userNameEl) userNameEl.textContent = user.full_name;
    if (userRoleEl) userRoleEl.textContent = user.role === 'teacher' ? 'Giáo viên Toán' : 'Học sinh';
    if (userAvatarEl) {
      userAvatarEl.textContent = user.full_name.charAt(0).toUpperCase();
      userAvatarEl.setAttribute('title', `${user.full_name} (${user.role === 'teacher' ? 'Giáo viên Toán' : 'Học sinh'})`);
    }

    // Gắn sự kiện nút đăng xuất (đồng bộ 2 chiều giữa Web Sách Tổng Ôn 9 & Web Ôn vào 10)
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.innerHTML = '🚪';
      logoutBtn.setAttribute('title', 'Đăng xuất');
      logoutBtn.setAttribute('aria-label', 'Đăng xuất');
      logoutBtn.onclick = async (e) => {
        e.preventDefault();
        const confirmLogout = await showConfirm('Đăng xuất', 'Bạn có chắc chắn muốn đăng xuất khỏi cả 2 hệ thống không?');
        if (confirmLogout) {
          await performSyncedLogout();
        }
      };
    }

    enforceIconOnlyNavbar();

    // Toggle menu di động
    const mobileToggle = document.querySelector('.mobile-toggle');
    const navMenu = document.querySelector('.nav-menu');
    if (mobileToggle && navMenu) {
      mobileToggle.onclick = () => {
        navMenu.classList.toggle('show');
      };
    }

    return user;
  } catch (error) {
    console.error('Lỗi kiểm tra phiên:', error);
    return null;
  }
}

// ============================================================
// HỆ THỐNG CHUYỂN ĐỔI GIAO DIỆN (DROPDOWN MENU HIỂN THỊ DANH SÁCH)
// ============================================================
const THEMES_INFO = {
  cozy: {
    name: 'Thư viện ấm',
    icon: '🏛️',
    desc: 'Cozy Library • Trầm lắng & Dễ đọc'
  },
  academic: {
    name: 'Học thuật tĩnh lặng',
    icon: '🖋️',
    desc: 'Focus OS • Giấy ngà & Tập trung sâu'
  },
  minimal: {
    name: 'Tối giản',
    icon: '◻️',
    desc: 'Minimalism • Đơn sắc & Tập trung'
  },
  classic: {
    name: 'Hiện đại',
    icon: '⚡',
    desc: 'Classic Blue • Trực quan & Năng động'
  }
};

function getCurrentTheme() {
  return localStorage.getItem('app-theme') || 'cozy';
}

function applyTheme(theme) {
  document.documentElement.classList.remove('theme-classic', 'theme-cozy', 'theme-minimal', 'theme-academic');
  document.body.classList.remove('theme-classic', 'theme-cozy', 'theme-minimal', 'theme-academic');

  if (theme === 'classic') {
    document.documentElement.classList.add('theme-classic');
    document.body.classList.add('theme-classic');
  } else if (theme === 'minimal') {
    document.documentElement.classList.add('theme-minimal');
    document.body.classList.add('theme-minimal');
  } else if (theme === 'academic') {
    document.documentElement.classList.add('theme-academic');
    document.body.classList.add('theme-academic');
  } else {
    document.documentElement.classList.add('theme-cozy');
    document.body.classList.add('theme-cozy');
  }
  localStorage.setItem('app-theme', theme);
  updateThemeSwitcherUI(theme);
  updateBrandTexts(theme);
  window.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme } }));
}

function toggleAppTheme() {
  const current = getCurrentTheme();
  const themes = ['cozy', 'classic', 'minimal'];
  const nextIdx = (themes.indexOf(current) + 1) % themes.length;
  applyTheme(themes[nextIdx]);
}

function updateThemeSwitcherUI(theme) {
  const info = THEMES_INFO[theme] || THEMES_INFO['cozy'];
  document.querySelectorAll('.theme-current-icon').forEach(el => el.textContent = info.icon);
  document.querySelectorAll('.theme-dropdown-trigger').forEach(el => {
    el.title = `Đổi phong cách giao diện: ${info.name}`;
  });

  document.querySelectorAll('.theme-dropdown-item').forEach(item => {
    item.classList.remove('active');
  });
  document.querySelectorAll(`.theme-opt-${theme}`).forEach(item => {
    item.classList.add('active');
  });
}

// ============================================================
// CHUẨN HOÁ THANH TRÊN CÙNG THÀNH DẠNG ICON-ONLY (CHỈ HIỂN THỊ ICON)
// ============================================================
function enforceIconOnlyNavbar() {
  // 1. Phân tách icon và nhãn văn bản cho toàn bộ liên kết điều hướng
  document.querySelectorAll('.nav-menu a, .student-nav-menu a, nav a.nav-link').forEach(link => {
    if (!link.querySelector('.nav-icon')) {
      const fullText = link.textContent.trim();
      const match = fullText.match(/^([\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA00}-\u{1FAFF}✨🏛️⚡◻️📊👥📝📖📜💾]+)\s*(.*)$/u);
      if (match) {
        const icon = match[1];
        const label = match[2];
        link.innerHTML = `<span class="nav-icon">${icon}</span><span class="nav-text">${label}</span>`;
        if (!link.getAttribute('title')) {
          link.setAttribute('title', label || fullText);
        }
      } else {
        if (!link.getAttribute('title')) {
          link.setAttribute('title', fullText);
        }
      }
    }
  });

  // 2. Gắn tooltip cho Logo thương hiệu
  const brandLink = document.querySelector('.nav-brand');
  const brandTitle = document.querySelector('.brand-text h1');
  if (brandLink && !brandLink.getAttribute('title')) {
    brandLink.setAttribute('title', brandTitle ? brandTitle.textContent.trim() : 'Trang chủ');
  }

  // 3. Gắn tooltip cho Avatar người dùng
  const userAvatar = document.querySelector('.user-avatar');
  const userName = document.querySelector('.user-name');
  const userRole = document.querySelector('.user-role');
  if (userAvatar && !userAvatar.getAttribute('title')) {
    const nameStr = userName ? userName.textContent.trim() : 'Người dùng';
    const roleStr = userRole ? userRole.textContent.trim() : '';
    userAvatar.setAttribute('title', roleStr ? `${nameStr} (${roleStr})` : nameStr);
  }

  // 4. Biến nút Đăng xuất thành icon 🚪
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn && logoutBtn.textContent.trim() === 'Đăng xuất') {
    logoutBtn.innerHTML = '🚪';
    logoutBtn.setAttribute('title', 'Đăng xuất');
    logoutBtn.setAttribute('aria-label', 'Đăng xuất');
  }

  // 5. Hỗ trợ lăn chuột cuộn ngang cho thanh menu khi nhiều mục & tự căn mục active vào khung nhìn
  document.querySelectorAll('.nav-menu, .student-nav-menu').forEach(menu => {
    if (menu.dataset.hscrollBound) return;
    menu.dataset.hscrollBound = '1';
    menu.addEventListener('wheel', (e) => {
      if (menu.scrollWidth > menu.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        menu.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    const activeItem = menu.querySelector('a.active');
    if (activeItem) {
      try { activeItem.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } catch (e) {}
    }
  });
}

function cleanOrRestoreEmojis(isMinimal) {
  const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA00}-\u{1FAFF}]/gu;

  // 1. Navigation links: Thanh trên cùng là icon-only nên luôn duy trì icon
  enforceIconOnlyNavbar();

  // 2. Action buttons
  document.querySelectorAll('.page-actions .btn').forEach(btn => {
    if (!btn.hasAttribute('data-orig-html')) {
      btn.setAttribute('data-orig-html', btn.innerHTML);
    }
    if (isMinimal) {
      btn.innerHTML = btn.getAttribute('data-orig-html').replace(emojiRegex, '').trim();
    } else {
      btn.innerHTML = btn.getAttribute('data-orig-html');
    }
  });

  // 3. Filter tabs
  document.querySelectorAll('.filter-tab').forEach(tab => {
    if (!tab.hasAttribute('data-orig-text')) {
      tab.setAttribute('data-orig-text', tab.textContent.trim());
    }
    if (isMinimal) {
      tab.textContent = tab.getAttribute('data-orig-text').replace(emojiRegex, '').trim();
    } else {
      tab.textContent = tab.getAttribute('data-orig-text');
    }
  });

  // 4. Card titles
  document.querySelectorAll('.card-title').forEach(title => {
    if (!title.hasAttribute('data-orig-text')) {
      title.setAttribute('data-orig-text', title.textContent.trim());
    }
    if (isMinimal) {
      title.textContent = title.getAttribute('data-orig-text').replace(emojiRegex, '').trim();
    } else {
      title.textContent = title.getAttribute('data-orig-text');
    }
  });

  // 5. Special hero elements
  const heroCandle = document.getElementById('student-hero-candle');
  const heroIcon = document.getElementById('student-hero-icon');
  const heroTag = document.getElementById('student-hero-tag');
  const heroBtn = document.getElementById('student-hero-btn');

  if (heroCandle) heroCandle.style.display = isMinimal ? 'none' : '';
  if (heroIcon) heroIcon.style.display = isMinimal ? 'none' : '';
  if (heroTag) {
    heroTag.textContent = isMinimal ? 'Bài tập tự luận' : 'Bàn Học Sĩ Tử';
  }
  if (heroBtn) {
    if (!heroBtn.hasAttribute('data-orig-text')) {
      heroBtn.setAttribute('data-orig-text', heroBtn.textContent.trim());
    }
    heroBtn.textContent = isMinimal ? 'Tài liệu lý thuyết' : heroBtn.getAttribute('data-orig-text');
  }

  // 6. Teacher greeting waving hand
  const pageTitleH2 = document.querySelector('.page-title h2');
  if (pageTitleH2) {
    pageTitleH2.childNodes.forEach(node => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.origValue) node.origValue = node.nodeValue;
        if (isMinimal) {
          node.nodeValue = node.origValue.replace(emojiRegex, '').trimEnd();
        } else {
          node.nodeValue = node.origValue;
        }
      }
    });
  }
}

function updateBrandTexts(theme) {
  const logoEl = document.querySelector('.brand-logo');
  const brandTitleEl = document.querySelector('.brand-text h1');
  const brandSubEl = document.querySelector('.brand-text p');
  const avatarEl = document.querySelector('.user-avatar');

  if (theme === 'classic') {
    if (logoEl) {
      logoEl.innerHTML = '∑';
      logoEl.style.background = 'linear-gradient(135deg, #10b981, #059669)';
      logoEl.style.color = '#FFFFFF';
    }
    if (brandTitleEl) brandTitleEl.textContent = 'TOÁN THCS';
    if (brandSubEl) {
      brandSubEl.textContent = window.location.pathname.includes('exam.html') ? 'Phòng Làm Bài Trực Tuyến' : 'Cổng Học Sinh';
    }
    if (avatarEl) avatarEl.style.background = '#10b981';
    cleanOrRestoreEmojis(false);
  } else if (theme === 'minimal') {
    if (logoEl) {
      logoEl.innerHTML = 'TL';
      logoEl.style.background = 'var(--text-main)';
      logoEl.style.color = 'var(--bg-page)';
    }
    if (brandTitleEl) brandTitleEl.textContent = 'TỰ LUẬN';
    if (brandSubEl) brandSubEl.textContent = 'Học tập & Ôn luyện';
    if (avatarEl) avatarEl.style.background = '#2563EB';
    cleanOrRestoreEmojis(true);
  } else if (theme === 'academic') {
    if (logoEl) {
      logoEl.innerHTML = '🖋️';
      logoEl.style.background = '#64745B';
      logoEl.style.color = '#F7F6F2';
    }
    if (brandTitleEl) brandTitleEl.textContent = 'FOCUS OS';
    if (brandSubEl) brandSubEl.textContent = 'Quiet Academic Edition';
    if (avatarEl) avatarEl.style.background = '#64745B';
    cleanOrRestoreEmojis(false);
  } else {
    if (logoEl) {
      logoEl.innerHTML = '🏛️';
      logoEl.style.background = '#788268';
      logoEl.style.color = '#FFFCF5';
    }
    if (brandTitleEl) brandTitleEl.textContent = 'THƯ VIỆN TOÁN 9';
    if (brandSubEl) brandSubEl.textContent = 'Phòng Ôn Thi Vào 10';
    if (avatarEl) avatarEl.style.background = '#788268';
    cleanOrRestoreEmojis(false);
  }
}

function getThemeDropdownHTML(current) {
  const currentInfo = THEMES_INFO[current] || THEMES_INFO['cozy'];
  return `
    <button type="button" class="theme-dropdown-trigger" aria-haspopup="true" aria-expanded="false" onclick="toggleThemeDropdown(event)" title="Đổi phong cách giao diện: ${currentInfo.name}">
      <span class="theme-current-icon">${currentInfo.icon}</span>
    </button>
    <div class="theme-dropdown-menu">
      <div class="theme-dropdown-header">Chọn phong cách giao diện</div>
      ${Object.keys(THEMES_INFO).map(key => {
        const item = THEMES_INFO[key];
        const isActive = key === current;
        return `
          <div class="theme-dropdown-item theme-opt-${key} ${isActive ? 'active' : ''}" onclick="selectTheme('${key}', event)">
            <div class="theme-item-left">
              <span class="theme-item-icon">${item.icon}</span>
              <div>
                <div class="theme-item-title">${item.name}</div>
                <div class="theme-item-desc">${item.desc}</div>
              </div>
            </div>
            <span class="theme-check">✓</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function toggleThemeDropdown(e) {
  if (e) e.stopPropagation();
  const wrapper = e.currentTarget.closest('.theme-dropdown-wrapper');
  if (!wrapper) return;
  const menu = wrapper.querySelector('.theme-dropdown-menu');
  const trigger = wrapper.querySelector('.theme-dropdown-trigger');
  
  const isOpen = menu.classList.contains('show');
  closeThemeDropdowns();
  
  if (!isOpen) {
    menu.classList.add('show');
    trigger.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
  }
}

function closeThemeDropdowns() {
  document.querySelectorAll('.theme-dropdown-menu').forEach(m => m.classList.remove('show'));
  document.querySelectorAll('.theme-dropdown-trigger').forEach(t => {
    t.classList.remove('open');
    t.setAttribute('aria-expanded', 'false');
  });
}

function selectTheme(theme, e) {
  if (e) e.stopPropagation();
  applyTheme(theme);
  closeThemeDropdowns();
}

function mountThemeSwitcher() {
  const current = getCurrentTheme();

  // 1. Nếu có container dành riêng trên trang login
  const loginSwitcher = document.getElementById('login-theme-switcher');
  if (loginSwitcher) {
    loginSwitcher.className = 'theme-dropdown-wrapper';
    loginSwitcher.innerHTML = getThemeDropdownHTML(current);
  }

  // 2. Chèn vào navbar ứng dụng nếu chưa có
  if (document.getElementById('app-theme-switcher')) return;

  const navUser = document.querySelector('.nav-user');
  const navContainer = document.querySelector('.nav-container');

  if (navUser || navContainer) {
    const switcher = document.createElement('div');
    switcher.id = 'app-theme-switcher';
    switcher.className = 'theme-dropdown-wrapper';
    switcher.innerHTML = getThemeDropdownHTML(current);

    if (navUser) {
      navUser.insertBefore(switcher, navUser.firstChild);
    } else if (navContainer) {
      navContainer.appendChild(switcher);
    }
  }
}

// Đóng dropdown khi bấm ra ngoài hoặc nhấn Esc
document.addEventListener('click', (e) => {
  if (!e.target.closest('.theme-dropdown-wrapper')) {
    closeThemeDropdowns();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeThemeDropdowns();
  }
});

// Chạy khởi tạo lớp Theme ngay lập tức để tránh chớp màn hình (FOUC)
(function initThemeImmediately() {
  const saved = localStorage.getItem('app-theme') || 'cozy';
  document.documentElement.classList.add(`theme-${saved}`);
})();

// Khi tài liệu tải xong, gắn giao diện nút chuyển đổi và áp dụng các thành phần giao diện
document.addEventListener('DOMContentLoaded', () => {
  const current = getCurrentTheme();
  applyTheme(current);
  mountThemeSwitcher();
  enforceIconOnlyNavbar();

  // Đảm bảo thanh trên cùng luôn duy trì dạng icon-only sau khi nạp dữ liệu động
  setTimeout(enforceIconOnlyNavbar, 100);
  setTimeout(enforceIconOnlyNavbar, 500);
  setTimeout(enforceIconOnlyNavbar, 1500);

  // Quét làm sạch emoji nếu đang ở chế độ Tối Giản sau khi các dữ liệu động tải
  if (current === 'minimal') {
    setTimeout(() => cleanOrRestoreEmojis(true), 300);
    setTimeout(() => cleanOrRestoreEmojis(true), 1200);
  }
});

// ============================================================
// ĐĂNG NHẬP / ĐĂNG XUẤT LIÊN THÔNG 2 CHIỀU (CROSS-SITE SSO)
// ============================================================
const SSO_MAIN_ORIGIN = 'https://n-thi-v-o-10.vercel.app';
const SSO_BOOK_ORIGIN = 'https://sach-tong-on-toan-9.vercel.app';

function getPeerOrigin() {
  const cur = window.location.origin;
  if (cur === SSO_MAIN_ORIGIN) return SSO_BOOK_ORIGIN;
  if (cur === SSO_BOOK_ORIGIN) return SSO_MAIN_ORIGIN;
  if (cur === 'http://localhost:3000') return 'http://localhost:3001';
  if (cur === 'http://localhost:3001') return 'http://localhost:3000';
  return SSO_MAIN_ORIGIN;
}

function isPeerSiteUrl(href) {
  if (!href) return false;
  try {
    const u = new URL(href, window.location.origin);
    if (u.origin === window.location.origin) return false;
    return [SSO_MAIN_ORIGIN, SSO_BOOK_ORIGIN, 'http://localhost:3000', 'http://localhost:3001'].includes(u.origin);
  } catch (e) {
    return false;
  }
}

async function openCrossSiteWithSso(targetHref, openNewTab = false) {
  let u;
  try {
    u = new URL(targetHref, window.location.origin);
  } catch (e) {
    window.location.href = targetHref;
    return;
  }

  const nextPath = (u.pathname || '/') + (u.search || '') + (u.hash || '');
  let popup = null;
  if (openNewTab) {
    popup = window.open('about:blank', '_blank');
  }

  try {
    const headers = { 'Accept': 'application/json' };
    const token = localStorage.getItem('token');
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const resp = await fetch('/api/auth/sso-ticket', {
      method: 'POST',
      headers,
      credentials: 'include'
    });
    const data = await resp.json();
    if (resp.ok && data && data.ticket) {
      const ssoUrl = `${u.origin}/api/auth/sso-exchange?ticket=${encodeURIComponent(data.ticket)}&next=${encodeURIComponent(nextPath)}`;
      if (popup) {
        popup.location.href = ssoUrl;
      } else {
        window.location.href = ssoUrl;
      }
      return;
    }
  } catch (e) {}

  if (popup) {
    popup.location.href = u.toString();
  } else {
    window.location.href = u.toString();
  }
}

async function performSyncedLogout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch (e) {}
  try {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  } catch (e) {}

  const peer = getPeerOrigin();
  const returnUrl = window.location.origin + '/login.html';
  if (peer && peer !== window.location.origin && window.location.protocol.startsWith('http')) {
    window.location.href = `${peer}/api/auth/sso-logout?next=${encodeURIComponent(returnUrl)}`;
  } else {
    window.location.href = '/login.html';
  }
}

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest('a[href]');
  if (!link) return;
  const href = link.getAttribute('href');
  if (!isPeerSiteUrl(href)) return;
  if (!localStorage.getItem('token') && !localStorage.getItem('user')) return;
  e.preventDefault();
  const openNewTab = link.getAttribute('target') === '_blank';
  openCrossSiteWithSso(link.href, openNewTab);
});
