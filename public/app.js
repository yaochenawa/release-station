/* ================= 发布站 · 前端逻辑 ================= */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const state = {
  section: 'videos',   // videos | articles | images，三个板块互相独立
  q: '',
  sort: 'new',
  videos: [],
  articles: [],
  novels: [],
  images: [],
  me: localStorage.getItem('pub_name') || '',
  uploading: false,
  uploadingImage: false,
  adminKey: localStorage.getItem('pub_admin_key') || '',
  isAdmin: false,
};

const grid = $('#grid');
const empty = $('#empty');
const searchInput = $('#search');

/* ---------------- 工具 ---------------- */
function fmtSize(n) {
  if (!n && n !== 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + units[i];
}

function fmtDuration(sec) {
  if (sec == null || isNaN(sec)) return null;
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

function fmtDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const diff = (now - d) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
  if (d.getFullYear() === now.getFullYear())
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[<>&"']/g,
    c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg, type = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transition = 'opacity .3s';
    setTimeout(() => t.remove(), 320);
  }, 2600);
}

function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

/* ---------------- 加载当前板块列表 ---------------- */
async function loadList() {
  const apis = { videos: '/api/videos', articles: '/api/articles', images: '/api/images' };
  const qs = `q=${encodeURIComponent(state.q)}&sort=${state.sort}`;
  try {
    if (state.section === 'articles') {
      // 文章板块同时拉文章列表和小说列表
      const [ra, rn] = await Promise.all([
        fetch(`${apis.articles}?${qs}`),
        fetch(`/api/novels?${qs}`),
      ]);
      const da = await ra.json();
      const dn = await rn.json();
      state.articles = da.articles || [];
      state.novels = dn.novels || [];
    } else {
      const r = await fetch(`${apis[state.section]}?${qs}`);
      const data = await r.json();
      if (state.section === 'images') state.images = data.images || [];
      else state.videos = data.videos || [];
    }
    render();
  } catch {
    toast('网络请求失败，请确认服务器已启动', 'err');
  }
}

async function loadStats() {
  try {
    const r = await fetch('/api/stats');
    const s = await r.json();
    const parts = [];
    if (s.count > 0) parts.push(`共 ${s.count} 个视频 · ${fmtSize(s.totalSize)}`);
    if (s.articleCount > 0) parts.push(`${s.articleCount} 篇文章`);
    if (s.novelCount > 0) parts.push(`${s.novelCount} 部小说`);
    if (s.imageCount > 0) parts.push(`${s.imageCount} 张图片`);
    $('#statsText').textContent = parts.join(' · ');
  } catch { /* ignore */ }
}

/* ---------------- 渲染 ---------------- */
function fmtWords(n) {
  if (!n && n !== 0) return '';
  return n >= 10000 ? (n / 10000).toFixed(1) + ' 万字' : n + ' 字';
}

function render() {
  stopAllPreviews();
  grid.innerHTML = '';
  const isArticles = state.section === 'articles';
  const isImages = state.section === 'images';
  grid.classList.toggle('article-grid', isArticles);
  grid.classList.toggle('image-grid', isImages);
  const list = isArticles ? state.articles : isImages ? state.images : state.videos;

  const hasAny = isArticles ? (list.length || state.novels.length) : list.length;
  if (!hasAny) {
    empty.hidden = false;
    if (state.q) {
      const kind = isArticles ? '文章' : isImages ? '图片' : '视频';
      $('#emptyTitle').textContent = `没有找到「${state.q}」相关的${kind}`;
      $('#emptySub').textContent = '换个关键词试试，比如标题、内容摘要或发布者昵称';
    } else if (isArticles) {
      $('#emptyIcon').textContent = '📝';
      $('#emptyTitle').textContent = '还没有文章';
      $('#emptySub').textContent = '点击右上角「发布文章」写一篇，或点「📚 导入小说」选择小说文件夹；也可以把 .md / .txt 放进 articles 文件夹后点「扫描导入」';
    } else if (isImages) {
      $('#emptyIcon').textContent = '🖼️';
      $('#emptyTitle').textContent = '还没有图片';
      $('#emptySub').textContent = '点击右上角「上传图片」，或把图片文件放进 images 文件夹后点「扫描导入」';
    } else {
      $('#emptyIcon').textContent = '🎬';
      $('#emptyTitle').textContent = '还没有视频';
      $('#emptySub').textContent = '点击右上角「上传视频」，或把视频文件放进发布站文件夹后点「扫描导入」';
    }
  } else {
    empty.hidden = true;
  }

  if (isImages) {
    for (const im of list) {
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.id = im.id;
      card.innerHTML = `
        <div class="thumb-wrap">
          <img loading="lazy" src="/thumb/${im.id}" alt="" draggable="false">
          ${im.width ? `<span class="duration-badge">${im.width}×${im.height}</span>` : ''}
        </div>
        <div class="card-body">
          <div class="card-title">${escapeHtml(im.title)}</div>
          <div class="card-meta">
            <span class="uploader">${escapeHtml(im.uploader)}</span>
            <span class="dot"></span><span>${fmtDate(im.uploadedAt)}</span>
            <span class="dot"></span><span>${im.views || 0} 次查看</span>
          </div>
        </div>`;
      card.addEventListener('click', () => openImageViewer(im.id));
      grid.appendChild(card);
    }
    loadStats();
    return;
  }

  if (isArticles) {
    // 小说卡片排在最前（文件夹批量导入识别出的整本书）
    for (const n of state.novels) {
      const card = document.createElement('div');
      card.className = 'acard novel-card';
      card.dataset.id = n.id;
      card.innerHTML = `
        <div class="acard-top">
          <span class="acard-mark novel-mark">书</span>
          <span class="acard-words">${n.volumeCount || 0} 卷 ${n.chapterCount || 0} 章</span>
        </div>
        <div class="acard-title">📚 ${escapeHtml(n.title)}</div>
        ${n.desc ? `<div class="acard-excerpt">${escapeHtml(n.desc)}</div>` : ''}
        <div class="card-meta">
          <span class="uploader">${escapeHtml(n.uploader)}</span>
          <span class="dot"></span><span>${n.totalWords ? fmtWords(n.totalWords) : '尚未收录字数'}</span>
          <span class="dot"></span><span>${fmtDate(n.uploadedAt)}</span>
          <span class="dot"></span><span>${n.views || 0} 次阅读</span>
        </div>`;
      card.addEventListener('click', () => openNovel(n.id));
      grid.appendChild(card);
    }

    for (const a of list) {
      const card = document.createElement('div');
      card.className = 'acard';
      card.dataset.id = a.id;
      card.innerHTML = `
        <div class="acard-top">
          <span class="acard-mark">文</span>
          ${a.words ? `<span class="acard-words">${fmtWords(a.words)}</span>` : ''}
        </div>
        <div class="acard-title">${escapeHtml(a.title)}</div>
        ${a.excerpt ? `<div class="acard-excerpt">${escapeHtml(a.excerpt)}</div>` : ''}
        <div class="card-meta">
          <span class="uploader">${escapeHtml(a.uploader)}</span>
          <span class="dot"></span><span>${fmtDate(a.uploadedAt)}</span>
          <span class="dot"></span><span>${a.views || 0} 次阅读</span>
        </div>`;
      card.addEventListener('click', () => openArticle(a.id));
      grid.appendChild(card);
    }
    loadStats();
    return;
  }

  for (const v of list) {
    const dur = fmtDuration(v.duration);
    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.id = v.id;

    card.innerHTML = `
      <div class="thumb-wrap">
        ${v.size > 5 * 1024 * 1024 ? '<span class="hd-badge">HD</span>' : ''}
        <img loading="lazy" src="/thumb/${v.id}" alt="" draggable="false">
        ${dur ? `<span class="duration-badge">${dur}</span>` : ''}
      </div>
      <div class="card-body">
        <div class="card-title">${escapeHtml(v.title)}</div>
        <div class="card-meta">
          <span class="uploader">${escapeHtml(v.uploader)}</span>
          <span class="dot"></span><span>${fmtDate(v.uploadedAt)}</span>
          <span class="dot"></span><span>${v.views || 0} 次观看</span>
        </div>
      </div>`;

    card.addEventListener('click', () => openPlayer(v.id));

    // 桌面端：悬停 600ms 后静音预览播放
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
      card.addEventListener('mouseenter', () => schedulePreview(card, v.id));
      card.addEventListener('mouseleave', () => { cancelPreview(card); stopAllPreviews(); });
    }

    grid.appendChild(card);
  }

  loadStats();
}

/* ---------------- 悬停预览（仅桌面端） ---------------- */
let previewTimer = null;
let previewVideo = null;

function schedulePreview(card, id) {
  cancelPreview();
  previewTimer = setTimeout(() => {
    stopAllPreviews();
    const img = $('.thumb-wrap img', card);
    const wrap = $('.thumb-wrap', card);
    previewVideo = document.createElement('video');
    previewVideo.src = `/file/${id}`;
    previewVideo.muted = true;
    previewVideo.loop = true;
    previewVideo.playsInline = true;
    previewVideo.setAttribute('playsinline', '');
    previewVideo.style.opacity = '0';
    previewVideo.addEventListener('loadeddata', () => {
      previewVideo.style.opacity = '1';
      previewVideo.play().catch(() => {});
    });
    wrap.appendChild(previewVideo);
    img.style.opacity = '0';
  }, 600);
}

function cancelPreview() {
  if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
}

function stopAllPreviews() {
  if (previewVideo) {
    previewVideo.pause();
    previewVideo.removeAttribute('src');
    previewVideo.load();
    previewVideo.remove();
    previewVideo = null;
  }
  $$('.thumb-wrap img').forEach(i => (i.style.opacity = ''));
  $$('.thumb-wrap video').forEach(v => v.remove());
}

/* ---------------- 管理员 ---------------- */
const adminModal = $('#adminModal');
const btnAdmin = $('#btnAdmin');

function setIsAdmin(on) {
  state.isAdmin = on;
  btnAdmin.classList.toggle('active', on);
  btnAdmin.title = on ? '管理员模式（点击管理密钥）' : '管理员密钥';
  $('#btnAdminExit').hidden = !on;
}

async function verifyAdminKey(key, silent = false) {
  try {
    const r = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: { 'X-Admin-Key': key },
    });
    if (r.ok) {
      state.adminKey = key;
      localStorage.setItem('pub_admin_key', key);
      setIsAdmin(true);
      if (!silent) toast('管理员模式已开启 ✅', 'ok');
      return true;
    }
    if (!silent) toast('密钥不正确', 'err');
  } catch {
    if (!silent) toast('网络错误', 'err');
  }
  return false;
}

btnAdmin.addEventListener('click', () => {
  $('#inAdminKey').value = state.adminKey;
  adminModal.hidden = false;
  document.body.style.overflow = 'hidden';
  if (!state.isAdmin) $('#inAdminKey').focus();
});

$('#btnAdminOk').addEventListener('click', async () => {
  const key = $('#inAdminKey').value.trim();
  if (!key) { toast('请输入密钥（在启动网站的终端窗口里查看）', 'err'); return; }
  if (await verifyAdminKey(key)) {
    adminModal.hidden = true;
    document.body.style.overflow = '';
  }
});

$('#inAdminKey').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('#btnAdminOk').click();
});

$('#btnAdminExit').addEventListener('click', () => {
  state.adminKey = '';
  localStorage.removeItem('pub_admin_key');
  setIsAdmin(false);
  adminModal.hidden = true;
  document.body.style.overflow = '';
  toast('已退出管理员模式');
});

/* 页面加载时若本地存有密钥则静默验证 */
if (state.adminKey) verifyAdminKey(state.adminKey, true);

/* ---------------- 播放器 ---------------- */
function openPlayer(id) {
  const v = state.videos.find(x => x.id === id);
  if (!v) return;
  stopAllPreviews();

  const host = $('#playerHost');
  host.innerHTML = '';
  const video = document.createElement('video');
  video.controls = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.preload = 'metadata';
  video.src = `/file/${v.id}`;
  host.appendChild(video);

  $('#pvTitle').textContent = v.title;
  const dur = fmtDuration(v.duration);
  $('#pvMeta').innerHTML =
    `<span class="uploader">${escapeHtml(v.uploader)}</span>` +
    `<span>·</span><span>${fmtDate(v.uploadedAt)}</span>` +
    (dur ? `<span>·</span><span>时长 ${dur}</span>` : '') +
    `<span>·</span><span>${fmtSize(v.size)}</span>` +
    `<span>·</span><span>${v.views || 0} 次观看</span>` +
    `<span>·</span><span>${(v.ext || '').toUpperCase()} 原画</span>`;
  $('#pvDesc').textContent = v.desc || '';
  $('#pvDesc').hidden = !v.desc;
  $('#pvDownload').href = `/file/${v.id}`;
  $('#pvDownload').setAttribute('download', v.origName || v.title);

  const isMine = state.me && v.uploader.toLowerCase() === state.me.toLowerCase();
  const canManage = isMine || state.isAdmin;
  $('#pvDelete').hidden = !canManage;
  $('#pvDelete').textContent = isMine ? '删除' : '删除（管理员）';
  $('#pvEditBtn').hidden = !canManage;
  hideEditForm();
  $('#pvDelete').onclick = () => deleteVideo(v.id);
  $('#pvEditBtn').onclick = () => showEditForm(v);

  $('#playerModal').hidden = false;
  document.body.style.overflow = 'hidden';

  // 播放量 +1
  fetch(`/api/videos/${v.id}/view`, { method: 'POST' }).catch(() => {});
  v.views = (v.views || 0) + 1;
}

function closePlayer() {
  const host = $('#playerHost');
  const video = host.querySelector('video');
  if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
  host.innerHTML = '';
  $('#playerModal').hidden = true;
  document.body.style.overflow = '';
  loadList();
}

/* ---------------- 编辑标题与文案（本人或管理员） ---------------- */
let editingVideo = null;

function showEditForm(v) {
  editingVideo = v;
  $('#editTitle').value = v.title;
  $('#editDesc').value = v.desc || '';
  $('#pvEdit').hidden = false;
  $('#pvEditActions').hidden = false;
  $('#pvEditBtn').hidden = true;
  $('#editTitle').focus();
}

function hideEditForm() {
  editingVideo = null;
  $('#pvEdit').hidden = true;
  $('#pvEditActions').hidden = true;
  $('#pvEditBtn').hidden = false;
}

$('#btnEditCancel').addEventListener('click', hideEditForm);

$('#btnEditSave').addEventListener('click', async () => {
  if (!editingVideo) return;
  const id = editingVideo.id;
  const body = {
    title: $('#editTitle').value.trim(),
    desc: $('#editDesc').value.trim(),
  };
  if (!body.title) { toast('标题不能为空', 'err'); return; }
  const headers = { 'Content-Type': 'application/json' };
  if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
  try {
    const r = await fetch(`/api/videos/${id}?by=${encodeURIComponent(state.me)}`, {
      method: 'PATCH', headers, body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '保存失败', 'err'); return; }
    // 同步本地状态并刷新播放器显示
    const idx = state.videos.findIndex(x => x.id === id);
    if (idx >= 0) state.videos[idx] = { ...state.videos[idx], ...data };
    $('#pvTitle').textContent = data.title;
    $('#pvDesc').textContent = data.desc || '';
    $('#pvDesc').hidden = !data.desc;
    hideEditForm();
    toast('已保存修改', 'ok');
  } catch {
    toast('网络错误', 'err');
  }
});

async function deleteVideo(id) {
  const v = state.videos.find(x => x.id === id);
  if (!v) return;
  const isAdminDel = !state.me || v.uploader.toLowerCase() !== state.me.toLowerCase();
  const tip = isAdminDel
    ? `【管理员】确定删除「${v.title}」（由 ${v.uploader} 上传）吗？文件将从服务器移除，不可恢复。`
    : `确定删除「${v.title}」吗？文件将从服务器上移除，不可恢复。`;
  if (!confirm(tip)) return;
  try {
    const headers = {};
    if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
    const r = await fetch(`/api/videos/${id}?by=${encodeURIComponent(state.me)}`, { method: 'DELETE', headers });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '删除失败', 'err'); return; }
    toast('已删除', 'ok');
    closePlayer();
  } catch {
    toast('网络错误', 'err');
  }
}

/* ================= 文章板块 ================= */

/* 轻量 Markdown 渲染：先整体转义 HTML，再叠加少量安全语法 */
function renderArticleContent(raw) {
  const lines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inCode = false, codeBuf = [], listBuf = [];

  const flushList = () => {
    if (listBuf.length) {
      out.push('<ul>' + listBuf.map(x => '<li>' + x + '</li>').join('') + '</ul>');
      listBuf = [];
    }
  };
  const inline = s => escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  for (const line of lines) {
    if (/^```/.test(line)) {
      if (inCode) {
        out.push('<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>');
        codeBuf = []; inCode = false;
      } else { flushList(); inCode = true; }
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }

    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flushList();
      const lvl = Math.min(5, h[1].length + 2);
      out.push(`<h${lvl}>` + inline(h[2]) + `</h${lvl}>`);
      continue;
    }
    const li = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) { listBuf.push(inline(li[1])); continue; }
    const bq = /^\s*>\s?(.*)$/.exec(line);
    if (bq) { flushList(); out.push('<blockquote>' + inline(bq[1]) + '</blockquote>'); continue; }
    if (!line.trim()) { flushList(); continue; }
    flushList();
    out.push('<p>' + inline(line) + '</p>');
  }
  if (inCode && codeBuf.length) out.push('<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>');
  flushList();
  return out.join('');
}

/* ---------------- 阅读文章 ---------------- */
let currentArticle = null;

async function openArticle(id) {
  let a;
  try {
    const r = await fetch(`/api/articles/${id}`);
    if (!r.ok) { toast('文章不存在', 'err'); return; }
    a = await r.json();
  } catch { toast('网络错误', 'err'); return; }

  currentArticle = a;
  hideArticleEdit();
  $('#arTitle').textContent = a.title;
  $('#arMeta').innerHTML =
    `<span class="uploader">${escapeHtml(a.uploader)}</span>` +
    `<span>·</span><span>${fmtDate(a.uploadedAt)}</span>` +
    (a.words ? `<span>·</span><span>${fmtWords(a.words)}</span>` : '') +
    `<span>·</span><span>${a.views || 0} 次阅读</span>`;
  $('#arContent').innerHTML = renderArticleContent(a.content || '');
  $('#arContent').hidden = false;

  const isMine = state.me && a.uploader.toLowerCase() === state.me.toLowerCase();
  const canManage = isMine || state.isAdmin;
  $('#arDelete').hidden = !canManage;
  $('#arDelete').textContent = isMine ? '删除' : '删除（管理员）';
  $('#arEditBtn').hidden = !canManage;
  $('#arEditBtn').onclick = () => showArticleEdit(a);
  $('#arDelete').onclick = () => deleteArticle(a.id);

  $('#articleModal').hidden = false;
  document.body.style.overflow = 'hidden';
  $('.article-box').scrollTop = 0;

  // 阅读量 +1
  fetch(`/api/articles/${id}/view`, { method: 'POST' }).catch(() => {});
}

function closeArticle() {
  currentArticle = null;
  $('#articleModal').hidden = true;
  document.body.style.overflow = '';
  loadList();
}

/* ---------------- 编辑文章（本人或管理员） ---------------- */
function showArticleEdit(a) {
  $('#arEditTitle').value = a.title;
  $('#arEditContent').value = a.content || '';
  $('#arContent').hidden = true;
  $('#arActions').hidden = true;
  $('#arEdit').hidden = false;
  $('#arEditTitle').focus();
}

function hideArticleEdit() {
  $('#arEdit').hidden = true;
  $('#arActions').hidden = false;
}

$('#arEditCancel').addEventListener('click', hideArticleEdit);

$('#arEditSave').addEventListener('click', async () => {
  if (!currentArticle) return;
  const id = currentArticle.id;
  const body = {
    title: $('#arEditTitle').value.trim(),
    content: $('#arEditContent').value,
  };
  if (!body.title) { toast('标题不能为空', 'err'); return; }
  if (!body.content.trim()) { toast('正文不能为空', 'err'); return; }
  const headers = { 'Content-Type': 'application/json' };
  if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
  try {
    const r = await fetch(`/api/articles/${id}?by=${encodeURIComponent(state.me)}`, {
      method: 'PATCH', headers, body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '保存失败', 'err'); return; }
    currentArticle = { ...currentArticle, ...data, content: body.content };
    $('#arTitle').textContent = data.title;
    $('#arContent').innerHTML = renderArticleContent(body.content);
    $('#arContent').hidden = false;
    hideArticleEdit();
    toast('已保存修改', 'ok');
    loadList();   // 后台刷新列表里的摘要
  } catch {
    toast('网络错误', 'err');
  }
});

async function deleteArticle(id) {
  const a = currentArticle;
  if (!a || a.id !== id) return;
  const isAdminDel = !state.me || a.uploader.toLowerCase() !== state.me.toLowerCase();
  const tip = isAdminDel
    ? `【管理员】确定删除文章「${a.title}」（由 ${a.uploader} 发布）吗？不可恢复。`
    : `确定删除文章「${a.title}」吗？不可恢复。`;
  if (!confirm(tip)) return;
  try {
    const headers = {};
    if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
    const r = await fetch(`/api/articles/${id}?by=${encodeURIComponent(state.me)}`, { method: 'DELETE', headers });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '删除失败', 'err'); return; }
    toast('已删除', 'ok');
    closeArticle();
  } catch {
    toast('网络错误', 'err');
  }
}

/* ================= 小说板块（文件夹批量导入识别出的整本书） ================= */

let currentNovel = null;      // 小说详情（含 volumes 完整目录）

function showNovelCatalog() {
  $('#nvReader').hidden = true;
  $('#nvCatalog').hidden = false;
  $('.novel-box').scrollTop = 0;
}

/* 打开小说：拉取完整目录树，渲染卷 + 章节 */
async function openNovel(id) {
  let n;
  try {
    const r = await fetch(`/api/novels/${id}`);
    if (!r.ok) { toast('小说不存在', 'err'); return; }
    n = await r.json();
  } catch { toast('网络错误', 'err'); return; }

  currentNovel = n;
  $('#nvTitle').textContent = n.title;
  $('#nvMeta').innerHTML =
    `<span class="uploader">${escapeHtml(n.uploader)}</span>` +
    `<span>·</span><span>${fmtDate(n.uploadedAt)}</span>` +
    `<span>·</span><span>${n.volumeCount || 0} 卷 ${n.chapterCount || 0} 章</span>` +
    (n.totalWords ? `<span>·</span><span>${fmtWords(n.totalWords)}</span>` : '') +
    `<span>·</span><span>${n.views || 0} 次阅读</span>`;
  $('#nvDesc').textContent = n.desc || '';
  $('#nvDesc').hidden = !n.desc;

  // 本地导入的小说只有管理员能删
  const isMine = state.me && n.uploader.toLowerCase() === state.me.toLowerCase();
  $('#nvDelete').hidden = !(isMine || state.isAdmin);
  $('#nvDelete').onclick = () => deleteNovel(n.id);

  renderNovelCatalog(n);
  showNovelCatalog();
  $('#novelModal').hidden = false;
  document.body.style.overflow = 'hidden';

  // 阅读量 +1
  fetch(`/api/novels/${n.id}/view`, { method: 'POST' }).catch(() => {});
}

function renderNovelCatalog(n) {
  const host = $('#nvVolumes');
  host.innerHTML = '';
  for (const vol of n.volumes || []) {
    const sec = document.createElement('div');
    sec.className = 'nv-volume';
    const head = document.createElement('div');
    head.className = 'nv-volume-name';
    head.textContent = `▸ ${vol.name}`;
    const chapWrap = document.createElement('div');
    chapWrap.className = 'nv-chapters';
    for (const ch of vol.chapters || []) {
      const b = document.createElement('button');
      b.className = 'nv-chapter';
      b.innerHTML =
        `<span class="nv-chapter-title">${escapeHtml(ch.title)}</span>` +
        (ch.words ? `<span class="nv-chapter-words">${fmtWords(ch.words)}</span>` : '');
      b.addEventListener('click', () => openNovelChapter(ch.id));
      chapWrap.appendChild(b);
    }
    head.addEventListener('click', () => chapWrap.classList.toggle('collapsed'));
    sec.appendChild(head);
    sec.appendChild(chapWrap);
    host.appendChild(sec);
  }
  if (!(n.volumes || []).length) {
    host.innerHTML = '<p class="novel-toc-empty">没有识别到章节文件</p>';
  }
}

/* 阅读某一章 */
async function openNovelChapter(chapterId) {
  if (!currentNovel) return;
  let ch;
  try {
    const r = await fetch(`/api/novels/${currentNovel.id}/chapters/${chapterId}`);
    if (!r.ok) { toast('章节不存在', 'err'); return; }
    ch = await r.json();
  } catch { toast('网络错误', 'err'); return; }

  $('#nvReader').hidden = false;
  $('#nvCatalog').hidden = true;
  $('#nvChapterTitle').textContent = ch.title;
  $('#nvChapterMeta').innerHTML =
    `<span>${escapeHtml(ch.novelTitle)}</span>` +
    `<span>·</span><span>${escapeHtml(ch.volume || '')}</span>` +
    `<span>·</span><span>第 ${ch.index + 1} / ${ch.total} 章</span>` +
    (ch.words ? `<span>·</span><span>${fmtWords(ch.words)}</span>` : '');
  $('#nvChapterContent').innerHTML = renderArticleContent(ch.content || '');
  $('#nvChapterPos').textContent = `${ch.index + 1} / ${ch.total}`;

  $('#nvPrev').disabled = !ch.prevId;
  $('#nvNext').disabled = !ch.nextId;
  $('#nvPrev').onclick = () => ch.prevId && openNovelChapter(ch.prevId);
  $('#nvNext').onclick = () => ch.nextId && openNovelChapter(ch.nextId);
  $('#nvTocBtn').onclick = showNovelCatalog;
  $('#nvBackToc').onclick = showNovelCatalog;
  $('.novel-box').scrollTop = 0;
}

function closeNovel() {
  currentNovel = null;
  $('#novelModal').hidden = true;
  document.body.style.overflow = '';
  loadList();
}

async function deleteNovel(id) {
  const n = currentNovel;
  if (!n || n.id !== id) return;
  const isAdminDel = !state.me || n.uploader.toLowerCase() !== state.me.toLowerCase();
  const tip = isAdminDel
    ? `【管理员】确定把小说「${n.title}」移出书架吗？（articles 里的源文件不会被删除）`
    : `确定把小说「${n.title}」移出书架吗？（articles 里的源文件不会被删除）`;
  if (!confirm(tip)) return;
  try {
    const headers = {};
    if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
    const r = await fetch(`/api/novels/${id}?by=${encodeURIComponent(state.me)}`, { method: 'DELETE', headers });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '删除失败', 'err'); return; }
    toast('已移出书架（源文件保留）', 'ok');
    closeNovel();
  } catch {
    toast('网络错误', 'err');
  }
}

/* ---------------- 导入小说文件夹（浏览器直接选文件夹） ---------------- */
const novelImportModal = $('#novelImportModal');
const novelFolderInput = $('#novelFolderInput');
let novelImportFiles = [];   // [{ rel, file }]
let novelImporting = false;

function openNovelImport() {
  if (novelImporting) return;
  $('#inNovelImportName').value = state.me;
  resetNovelImportUI();
  novelImportModal.hidden = false;
  document.body.style.overflow = 'hidden';
}

function resetNovelImportUI() {
  novelImportFiles = [];
  novelFolderInput.value = '';
  $('#novelImportForm').hidden = true;
  $('#novelImportProgress').hidden = true;
  $('#inNovelImportTitle').value = '';
  $('#novelImportChip').textContent = '';
  $('#novelImportSummary').textContent = '';
  $('#btnNovelImportDo').disabled = true;
  $('#btnNovelImportDo').textContent = '开始导入';
  $('#btnNovelImportCancel').hidden = true;
  novelImporting = false;
}

function closeNovelImport() {
  if (novelImporting && !confirm('正在导入，确定要取消吗？')) return;
  novelImportModal.hidden = true;
  document.body.style.overflow = '';
  resetNovelImportUI();
  loadList();
}

$('#novelFolderDropZone').addEventListener('click', () => novelFolderInput.click());

const NOVEL_JUNK_FILE = /^(thumbs\.db|desktop\.ini|\.ds_store)$/i;
function isChapterFile(f) {
  return /\.(md|markdown|txt)$/i.test(f.name)
    && !NOVEL_JUNK_FILE.test(f.name)
    && !f.name.startsWith('.') && !f.name.startsWith('$');
}

/* 选择文件夹后：过滤章节文件，按相对路径汇总卷结构 */
function prepareNovelImport(fileList) {
  const all = fileList.filter(f => f.webkitRelativePath);
  const good = all.filter(f => isChapterFile(f) && f.size <= 300 * 1024);
  const tooBig = all.filter(f => isChapterFile(f) && f.size > 300 * 1024);
  if (!good.length) {
    toast('这个文件夹里没有可导入的 .md / .txt 章节文件', 'err');
    return;
  }

  novelImportFiles = good.map(f => ({
    file: f,
    rel: f.webkitRelativePath.replace(/^[^/]+\//, ''),   // 去掉第一段（所选文件夹本身）
  }));

  const rootName = (all[0]?.webkitRelativePath || '').split('/')[0] || '';
  if (!$('#inNovelImportTitle').value.trim()) $('#inNovelImportTitle').value = rootName;
  $('#novelImportChip').textContent = `📚 ${rootName}（${good.length} 个章节文件` +
    (tooBig.length ? `；另有 ${tooBig.length} 个超大文件将被跳过` : '') + '）';

  const volCount = new Map();
  for (const it of novelImportFiles) {
    const vol = it.rel.includes('/') ? it.rel.split('/').slice(0, -1).join('/') : '';
    volCount.set(vol, (volCount.get(vol) || 0) + 1);
  }
  const lines = [...volCount.entries()].map(([vol, cnt]) =>
    vol ? `▸ ${escapeHtml(vol)}（${cnt} 章）` : `▸ 正文（${cnt} 章）`);
  $('#novelImportSummary').innerHTML = '<b>识别结果：</b><br>' +
    lines.slice(0, 8).join('<br>') +
    (lines.length > 8 ? `<br>… 共 ${lines.length} 个卷` : '');

  $('#novelImportForm').hidden = false;
  $('#btnNovelImportDo').disabled = false;
}

$('#btnNovelImportDo').addEventListener('click', async () => {
  const name = $('#inNovelImportName').value.trim();
  if (!name) { toast('请先填写昵称，方便大家知道是谁导入的', 'err'); $('#inNovelImportName').focus(); return; }
  const title = $('#inNovelImportTitle').value.trim();
  if (!title) { toast('请填写小说名', 'err'); $('#inNovelImportTitle').focus(); return; }
  state.me = name;
  localStorage.setItem('pub_name', name);

  novelImporting = true;
  const btn = $('#btnNovelImportDo');
  btn.disabled = true;
  btn.textContent = '导入中…';
  $('#btnNovelImportCancel').hidden = false;
  $('#novelImportProgress').hidden = false;
  $('#novelImportProgressBar').style.width = '0%';

  try {
    /* 逐个读取章节文件内容 */
    const files = [];
    for (let i = 0; i < novelImportFiles.length; i++) {
      const it = novelImportFiles[i];
      $('#novelImportProgressText').textContent =
        `读取文件 ${i + 1}/${novelImportFiles.length}：${it.rel}`;
      const content = await it.file.text();
      files.push({ rel: it.rel, content });
      $('#novelImportProgressBar').style.width =
        Math.round((i + 1) / novelImportFiles.length * 60) + '%';
    }

    $('#novelImportProgressText').textContent = '上传到服务器…';
    const r = await fetch('/api/novels/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, by: state.me, files }),
    });
    const d = await r.json();
    $('#novelImportProgressBar').style.width = '100%';
    if (!r.ok) {
      // 405/404 一般是网站还在跑旧版本进程（改动后没重启 start.bat）
      toast(r.status === 405 || r.status === 404
        ? '服务器还是旧版本，请关闭黑窗口后重新双击 start.bat 再试'
        : (d.error || '导入失败'), 'err');
      throw new Error('handled');
    }

    const skippedNote = d.skipped && d.skipped.length ? `，跳过 ${d.skipped.length} 个无效文件` : '';
    toast(`《${d.title}》导入成功：${d.written} 章${skippedNote}`, 'ok');
    novelImportModal.hidden = true;
    document.body.style.overflow = '';
    resetNovelImportUI();
    loadList();
    if (d.novelId) openNovel(d.novelId);   // 导入完直接打开看目录
  } catch (e) {
    if (e && e.message !== 'handled') toast('导入出错，请检查网络', 'err');
    novelImporting = false;
    $('#novelImportProgress').hidden = true;
    $('#btnNovelImportCancel').hidden = true;
    btn.disabled = false;
    btn.textContent = '开始导入';
  }
});

$('#btnNovelImportCancel').addEventListener('click', () => {
  novelImporting = false;
  $('#novelImportProgress').hidden = true;
  $('#btnNovelImportCancel').hidden = true;
  $('#btnNovelImportDo').disabled = false;
  $('#btnNovelImportDo').textContent = '开始导入';
  toast('已取消');
});

/* ---------------- 发布文章 ---------------- */
const composeModal = $('#composeModal');

function openCompose() {
  $('#inArtName').value = state.me;
  composeModal.hidden = false;
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#inArtTitle').focus(), 60);
}

function closeCompose() {
  const hasDraft = $('#inArtTitle').value.trim() || $('#inArtContent').value.trim();
  if (hasDraft && !confirm('文章还没发布，确定要放弃吗？')) return;
  $('#inArtTitle').value = '';
  $('#inArtContent').value = '';
  $('#artImportName').textContent = '';
  composeModal.hidden = true;
  document.body.style.overflow = '';
}

$('#btnArtImport').addEventListener('click', () => $('#artFileInput').click());

$('#artFileInput').addEventListener('change', () => {
  const f = $('#artFileInput').files[0];
  if (!f) return;
  if (f.size > 300 * 1024) { toast('文件太大（上限约 300KB 文本）', 'err'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    $('#inArtContent').value = String(reader.result || '');
    if (!$('#inArtTitle').value.trim()) $('#inArtTitle').value = f.name.replace(/\.[^.]+$/, '');
    $('#artImportName').textContent = `已导入：${f.name}`;
    toast('已导入文件内容，可以继续编辑', 'ok');
  };
  reader.onerror = () => toast('读取文件失败', 'err');
  reader.readAsText(f, 'utf-8');
});

$('#btnArtPublish').addEventListener('click', async () => {
  const name = $('#inArtName').value.trim();
  if (!name) { toast('请先填写昵称，方便大家知道是谁发布的', 'err'); $('#inArtName').focus(); return; }
  const title = $('#inArtTitle').value.trim();
  const content = $('#inArtContent').value;
  if (!title) { toast('请填写文章标题', 'err'); $('#inArtTitle').focus(); return; }
  if (!content.trim()) { toast('正文不能为空', 'err'); $('#inArtContent').focus(); return; }
  state.me = name;
  localStorage.setItem('pub_name', name);

  const btn = $('#btnArtPublish');
  btn.disabled = true;
  btn.textContent = '发布中…';
  try {
    const r = await fetch('/api/articles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, content, by: state.me }),
    });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '发布失败', 'err'); return; }
    toast(`「${title}」发布成功`, 'ok');
    $('#inArtTitle').value = '';
    $('#inArtContent').value = '';
    $('#artImportName').textContent = '';
    composeModal.hidden = true;
    document.body.style.overflow = '';
    loadList();
  } catch {
    toast('网络错误，发布失败', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '发布文章';
  }
});

/* ================= 图片板块 ================= */

/* ---------------- 查看图片 ---------------- */
let currentImage = null;

function openImageViewer(id) {
  const im = state.images.find(x => x.id === id);
  if (!im) return;
  currentImage = im;
  hideImageEdit();
  $('#imgView').src = `/file/${im.id}`;
  $('#ivTitle').textContent = im.title;
  const dims = im.width ? `${im.width}×${im.height}` : '';
  $('#ivMeta').innerHTML =
    `<span class="uploader">${escapeHtml(im.uploader)}</span>` +
    `<span>·</span><span>${fmtDate(im.uploadedAt)}</span>` +
    (dims ? `<span>·</span><span>${dims}</span>` : '') +
    `<span>·</span><span>${fmtSize(im.size)}</span>` +
    `<span>·</span><span>${im.views || 0} 次查看</span>` +
    `<span>·</span><span>${(im.ext || '').toUpperCase()}</span>`;
  $('#ivDesc').textContent = im.desc || '';
  $('#ivDesc').hidden = !im.desc;
  $('#ivDownload').href = `/file/${im.id}`;
  $('#ivDownload').setAttribute('download', im.origName || im.title);

  const isMine = state.me && im.uploader.toLowerCase() === state.me.toLowerCase();
  const canManage = isMine || state.isAdmin;
  $('#ivDelete').hidden = !canManage;
  $('#ivDelete').textContent = isMine ? '删除' : '删除（管理员）';
  $('#ivEditBtn').hidden = !canManage;
  $('#ivEditBtn').onclick = () => showImageEdit(im);
  $('#ivDelete').onclick = () => deleteImage(im.id);

  $('#imageModal').hidden = false;
  document.body.style.overflow = 'hidden';

  // 查看量 +1
  fetch(`/api/images/${im.id}/view`, { method: 'POST' }).catch(() => {});
}

function closeImageViewer() {
  const img = $('#imgView');
  img.removeAttribute('src');
  currentImage = null;
  $('#imageModal').hidden = true;
  document.body.style.overflow = '';
  loadList();
}

/* ---------------- 编辑图片信息（本人或管理员） ---------------- */
let editingImage = null;

function showImageEdit(im) {
  editingImage = im;
  $('#ivEditTitle').value = im.title;
  $('#ivEditDesc').value = im.desc || '';
  $('#ivEdit').hidden = false;
  $('#ivEditActions').hidden = false;
  $('#ivActions').hidden = true;
  $('#ivEditTitle').focus();
}

function hideImageEdit() {
  editingImage = null;
  $('#ivEdit').hidden = true;
  $('#ivEditActions').hidden = true;
  $('#ivActions').hidden = false;
}

$('#ivEditCancel').addEventListener('click', hideImageEdit);

$('#ivEditSave').addEventListener('click', async () => {
  if (!editingImage) return;
  const id = editingImage.id;
  const body = {
    title: $('#ivEditTitle').value.trim(),
    desc: $('#ivEditDesc').value.trim(),
  };
  if (!body.title) { toast('标题不能为空', 'err'); return; }
  const headers = { 'Content-Type': 'application/json' };
  if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
  try {
    const r = await fetch(`/api/images/${id}?by=${encodeURIComponent(state.me)}`, {
      method: 'PATCH', headers, body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '保存失败', 'err'); return; }
    const idx = state.images.findIndex(x => x.id === id);
    if (idx >= 0) state.images[idx] = { ...state.images[idx], ...data };
    $('#ivTitle').textContent = data.title;
    $('#ivDesc').textContent = data.desc || '';
    $('#ivDesc').hidden = !data.desc;
    hideImageEdit();
    toast('已保存修改', 'ok');
  } catch {
    toast('网络错误', 'err');
  }
});

async function deleteImage(id) {
  const im = state.images.find(x => x.id === id);
  if (!im) return;
  const isAdminDel = !state.me || im.uploader.toLowerCase() !== state.me.toLowerCase();
  const tip = isAdminDel
    ? `【管理员】确定删除图片「${im.title}」（由 ${im.uploader} 上传）吗？文件将从服务器移除，不可恢复。`
    : `确定删除图片「${im.title}」吗？文件将从服务器上移除，不可恢复。`;
  if (!confirm(tip)) return;
  try {
    const headers = {};
    if (state.adminKey) headers['X-Admin-Key'] = state.adminKey;
    const r = await fetch(`/api/images/${id}?by=${encodeURIComponent(state.me)}`, { method: 'DELETE', headers });
    const data = await r.json();
    if (!r.ok) { toast(data.error || '删除失败', 'err'); return; }
    toast('已删除', 'ok');
    closeImageViewer();
  } catch {
    toast('网络错误', 'err');
  }
}

/* ---------------- 上传图片 ---------------- */
const imageUploadModal = $('#imageUploadModal');
const imgDropZone = $('#imgDropZone');
const imgFileInput = $('#imgFileInput');
const imgUploadForm = $('#imgUploadForm');
const imgProgressWrap = $('#imgProgressWrap');
const imgProgressBar = $('#imgProgressBar');
const imgProgressText = $('#imgProgressText');
const btnImgDoUpload = $('#btnImgDoUpload');
const btnImgCancel = $('#btnImgCancel');

let imgQueue = [];
let imgQueueTotal = 0;
let imgPending = null;    // { file, thumbBlob, width, height }
let imgXhr = null;

function openImageUpload() {
  if (state.uploadingImage) return;
  $('#inImgName').value = state.me;
  resetImageUploadUI();
  imageUploadModal.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeImageUpload() {
  if (state.uploadingImage && !confirm('正在上传，确定要取消吗？')) return;
  if (imgXhr) { imgXhr.abort(); imgXhr = null; }
  imageUploadModal.hidden = true;
  document.body.style.overflow = '';
  resetImageUploadUI();
  loadList();
}

function resetImageUploadUI() {
  imgQueue = []; imgQueueTotal = 0; imgPending = null; imgXhr = null;
  imgFileInput.value = '';
  imgUploadForm.hidden = true;
  imgProgressWrap.hidden = true;
  btnImgCancel.hidden = true;
  $('#inImgTitle').value = '';
  $('#inImgDesc').value = '';
  btnImgDoUpload.disabled = true;
  btnImgDoUpload.textContent = '开始上传';
  imgProgressBar.style.width = '0%';
  state.uploadingImage = false;
}

imgDropZone.addEventListener('click', () => imgFileInput.click());
imgDropZone.addEventListener('dragover', e => { e.preventDefault(); imgDropZone.classList.add('dragover'); });
imgDropZone.addEventListener('dragleave', () => imgDropZone.classList.remove('dragover'));
imgDropZone.addEventListener('drop', e => {
  e.preventDefault();
  imgDropZone.classList.remove('dragover');
  const files = [...e.dataTransfer.files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(f.name));
  if (!files.length) { toast('请选择图片文件', 'err'); return; }
  queueImageUploads(files);
});
imgFileInput.addEventListener('change', () => {
  const files = [...imgFileInput.files];
  if (files.length) queueImageUploads(files);
});

async function queueImageUploads(files) {
  imgQueue = files.slice();
  imgQueueTotal = imgQueue.length;
  // 多选时标题用各自文件名，隐藏标题输入框；单选时用输入框里的标题
  $('#imgTitleField').hidden = imgQueueTotal > 1;
  $('#inImgDesc').value = '';
  nextImgInQueue();
}

async function nextImgInQueue() {
  if (!imgQueue.length) {
    toast('全部上传完成 🎉', 'ok');
    imageUploadModal.hidden = true;
    document.body.style.overflow = '';
    resetImageUploadUI();
    loadList();
    return;
  }
  const file = imgQueue.shift();
  imgPending = { file, thumbBlob: null, width: null, height: null };
  imgFileInput.value = '';

  const remain = imgQueue.length;
  $('#imgFileChip').textContent = `🖼️ ${file.name}（${fmtSize(file.size)}）` +
    (remain ? `　·　还有 ${remain} 张待传` : '');
  imgUploadForm.hidden = false;
  btnImgDoUpload.disabled = false;
  btnImgDoUpload.textContent = remain ? '上传本张并继续' : '开始上传';

  if (imgQueueTotal === 1) $('#inImgTitle').value = file.name.replace(/\.[^.]+$/, '');

  // 后台生成缩略图和尺寸，不阻塞填写
  prepareImageMeta(file).then(meta => {
    if (imgPending && imgPending.file === file) {
      imgPending.thumbBlob = meta.thumb;
      imgPending.width = meta.w;
      imgPending.height = meta.h;
    }
  });
}

function prepareImageMeta(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const fail = () => { URL.revokeObjectURL(url); resolve({ w: null, h: null, thumb: null }); };
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      try {
        const scale = Math.min(1, 800 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(2, Math.round(w * scale));
        canvas.height = Math.max(2, Math.round(h * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(b => {
          URL.revokeObjectURL(url);
          resolve({ w, h, thumb: b });
        }, 'image/jpeg', 0.8);
      } catch { fail(); }
    };
    img.onerror = fail;
    setTimeout(fail, 15000);
    img.src = url;
  });
}

btnImgDoUpload.addEventListener('click', () => {
  const name = $('#inImgName').value.trim();
  if (!name) { toast('请先填写昵称，方便大家知道是谁上传的', 'err'); $('#inImgName').focus(); return; }
  if (imgQueueTotal === 1 && !$('#inImgTitle').value.trim()) {
    toast('请填写标题', 'err'); $('#inImgTitle').focus(); return;
  }
  state.me = name;
  localStorage.setItem('pub_name', name);
  startImageUpload();
});

function startImageUpload() {
  if (!imgPending || state.uploadingImage) return;
  const file = imgPending.file;
  const title = $('#inImgTitle').value.trim() || file.name;
  const desc = $('#inImgDesc').value.trim();

  state.uploadingImage = true;
  btnImgDoUpload.disabled = true;
  btnImgCancel.hidden = false;
  imgProgressWrap.hidden = false;
  imgProgressText.textContent = '准备上传…';

  const qs = new URLSearchParams({
    filename: file.name,
    title,
    desc,
    by: state.me,
  });
  if (imgPending.width) qs.set('width', String(imgPending.width));
  if (imgPending.height) qs.set('height', String(imgPending.height));

  const xhr = new XMLHttpRequest();
  imgXhr = xhr;
  xhr.open('POST', `/api/upload/image?${qs}`);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');

  xhr.upload.onprogress = e => {
    if (!e.lengthComputable) return;
    const pct = Math.floor(e.loaded / e.total * 100);
    imgProgressBar.style.width = pct + '%';
    imgProgressText.textContent = `${pct}%  ·  ${fmtSize(e.loaded)} / ${fmtSize(e.total)}`;
  };

  xhr.onload = async () => {
    imgXhr = null;
    if (xhr.status !== 200) {
      let msg = '上传失败';
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
      toast(msg, 'err');
      state.uploadingImage = false;
      btnImgDoUpload.disabled = false;
      btnImgCancel.hidden = true;
      imgProgressWrap.hidden = true;
      return;
    }
    const saved = JSON.parse(xhr.responseText);

    // 上传缩略图
    if (imgPending.thumbBlob) {
      imgProgressText.textContent = '生成缩略图…';
      try {
        await fetch(`/api/upload/${saved.id}/thumb`, { method: 'POST', body: imgPending.thumbBlob });
      } catch { /* 缩略图失败无所谓，查看时会显示原图 */ }
    }

    toast(`「${title}」上传成功`, 'ok');
    state.uploadingImage = false;
    nextImgInQueue();   // 继续队列里的下一张
  };

  xhr.onerror = () => {
    imgXhr = null;
    toast('上传出错，请检查网络', 'err');
    state.uploadingImage = false;
    btnImgDoUpload.disabled = false;
  };

  xhr.onabort = () => { imgXhr = null; };

  xhr.send(file);
}

btnImgCancel.addEventListener('click', () => {
  if (imgXhr) imgXhr.abort();
  state.uploadingImage = false;
  imgProgressWrap.hidden = true;
  btnImgCancel.hidden = true;
  btnImgDoUpload.disabled = false;
  toast('已取消上传');
});

/* ---------------- 上传 ---------------- */
const uploadModal = $('#uploadModal');
const dropZone = $('#dropZone');
const fileInput = $('#fileInput');
const uploadForm = $('#uploadForm');
const progressWrap = $('#progressWrap');
const progressBar = $('#progressBar');
const progressText = $('#progressText');
const btnDoUpload = $('#btnDoUpload');
const btnCancel = $('#btnCancel');

let pendingFile = null;
let pendingThumbBlob = null;
let pendingDuration = null;
let currentXhr = null;

function openUpload() {
  if (state.uploading) return;
  $('#inName').value = state.me;
  resetUploadUI();
  uploadModal.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeUpload() {
  if (state.uploading && !confirm('正在上传，确定要取消吗？')) return;
  if (currentXhr) { currentXhr.abort(); currentXhr = null; }
  uploadModal.hidden = true;
  document.body.style.overflow = '';
  resetUploadUI();
  loadList();
}

function resetUploadUI() {
  pendingFile = null; pendingThumbBlob = null; pendingDuration = null; currentXhr = null;
  fileInput.value = '';
  uploadForm.hidden = true;
  progressWrap.hidden = true;
  btnCancel.hidden = true;
  $('#inTitle').value = '';
  $('#inDesc').value = '';
  btnDoUpload.disabled = true;
  btnDoUpload.textContent = '开始上传';
  progressBar.style.width = '0%';
  state.uploading = false;
}

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const files = [...e.dataTransfer.files].filter(f => f.type.startsWith('video/') || /\.(mp4|mkv|webm|mov|avi|flv|ts|wmv|mpg|mpeg|3gp|m4v)$/i.test(f.name));
  if (!files.length) { toast('请选择视频文件', 'err'); return; }
  queueUploads(files);
});
fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  if (files.length) queueUploads(files);
});

/* 多个文件：逐个处理（每个都需要填写同一个标题策略：默认用文件名） */
let uploadQueue = [];

async function queueUploads(files) {
  uploadQueue = files.slice();
  await nextInQueue();
}

async function nextInQueue() {
  if (!uploadQueue.length) {
    toast('全部上传完成 🎉', 'ok');
    uploadModal.hidden = true;
    document.body.style.overflow = '';
    resetUploadUI();
    loadList();
    return;
  }
  const file = uploadQueue.shift();
  pendingFile = file;
  pendingThumbBlob = null;
  pendingDuration = null;

  // 标题默认为文件名（去掉扩展名）
  $('#inTitle').value = file.name.replace(/\.[^.]+$/, '');
  $('#inDesc').value = '';
  fileInput.value = '';

  $('#fileChip').textContent = `🎬 ${file.name}（${fmtSize(file.size)}）`;
  uploadForm.hidden = false;
  btnDoUpload.disabled = false;
  btnDoUpload.textContent = uploadQueue.length
    ? `开始上传（还有 ${uploadQueue.length} 个待传）`
    : '开始上传';

  // 后台生成缩略图和时长，不阻塞用户填写
  prepareMeta(file);
}

async function prepareMeta(file) {
  try {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'metadata';
    video.src = url;

    await new Promise((res, rej) => {
      video.onloadedmetadata = res;
      video.onerror = () => rej(new Error('浏览器无法解析该视频（可能是不支持的编码）'));
      setTimeout(() => rej(new Error('读取视频信息超时')), 15000);
    });
    pendingDuration = video.duration;

    // 跳到 10% 位置截一帧
    video.currentTime = Math.min(1.5, (video.duration || 2) * 0.12);
    await new Promise(res => { video.onseeked = res; setTimeout(res, 4000); });

    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 640 / (video.videoWidth || 640));
    canvas.width = Math.max(2, Math.round((video.videoWidth || 640) * scale));
    canvas.height = Math.max(2, Math.round((video.videoHeight || 360) * scale));
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

    pendingThumbBlob = await new Promise(res =>
      canvas.toBlob(b => res(b), 'image/jpeg', 0.78));

    URL.revokeObjectURL(url);
  } catch (e) {
    // 缩略图失败不阻塞上传，服务器会生成默认封面
    pendingThumbBlob = null;
    console.warn('缩略图生成失败:', e.message);
  }
}

btnDoUpload.addEventListener('click', () => {
  const name = $('#inName').value.trim();
  if (!name) { toast('请先填写昵称，方便大家知道是谁发布的', 'err'); $('#inName').focus(); return; }
  state.me = name;
  localStorage.setItem('pub_name', name);
  startUpload();
});

function startUpload() {
  if (!pendingFile || state.uploading) return;
  const title = $('#inTitle').value.trim() || pendingFile.name;
  const desc = $('#inDesc').value.trim();

  state.uploading = true;
  btnDoUpload.disabled = true;
  btnCancel.hidden = false;
  progressWrap.hidden = false;
  progressText.textContent = '准备上传…';

  const qs = new URLSearchParams({
    filename: pendingFile.name,
    title,
    desc,
    by: state.me,
  });
  if (pendingDuration) qs.set('duration', String(Math.round(pendingDuration)));

  const xhr = new XMLHttpRequest();
  currentXhr = xhr;
  xhr.open('POST', `/api/upload?${qs}`);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');

  xhr.upload.onprogress = e => {
    if (!e.lengthComputable) return;
    const pct = Math.floor(e.loaded / e.total * 100);
    progressBar.style.width = pct + '%';
    progressText.textContent =
      `${pct}%  ·  ${fmtSize(e.loaded)} / ${fmtSize(e.total)}`;
  };

  xhr.onload = async () => {
    currentXhr = null;
    if (xhr.status !== 200) {
      let msg = '上传失败';
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
      toast(msg, 'err');
      state.uploading = false;
      btnDoUpload.disabled = false;
      btnCancel.hidden = true;
      progressWrap.hidden = true;
      return;
    }
    const saved = JSON.parse(xhr.responseText);

    // 上传缩略图
    if (pendingThumbBlob) {
      progressText.textContent = '生成封面…';
      try {
        await fetch(`/api/upload/${saved.id}/thumb`, { method: 'POST', body: pendingThumbBlob });
      } catch { /* 封面失败无所谓 */ }
    }

    toast(`「${title}」发布成功`, 'ok');
    state.uploading = false;
    nextInQueue();   // 继续队列里的下一个文件
  };

  xhr.onerror = () => {
    currentXhr = null;
    toast('上传出错，请检查网络', 'err');
    state.uploading = false;
    btnDoUpload.disabled = false;
  };

  xhr.onabort = () => { currentXhr = null; };

  xhr.send(pendingFile);
}

btnCancel.addEventListener('click', () => {
  if (currentXhr) currentXhr.abort();
  state.uploading = false;
  progressWrap.hidden = true;
  btnCancel.hidden = true;
  btnDoUpload.disabled = false;
  toast('已取消上传');
});

/* ---------------- 扫描导入 ---------------- */
$('#btnScan').addEventListener('click', async () => {
  try {
    const r = await fetch('/api/scan', { method: 'POST' });
    const d = await r.json();
    if (d.imported > 0 || d.novelChapters > 0) {
      const parts = [];
      if (d.videos) parts.push(`${d.videos} 个视频`);
      if (d.articles) parts.push(`${d.articles} 篇文章`);
      if (d.novels) parts.push(`${d.novels} 部小说（${d.novelChapters} 章）`);
      else if (d.novelChapters) parts.push(`小说新增 ${d.novelChapters} 章`);
      toast(`已导入 ${parts.join('、')}`, 'ok');
    } else {
      toast('没有发现新文件', '');
    }
    loadList();
  } catch { toast('扫描失败', 'err'); }
});

/* ---------------- 搜索与排序 ---------------- */
searchInput.addEventListener('input', debounce(() => {
  state.q = searchInput.value.trim();
  loadList();
}, 250));

$('#sortTabs').addEventListener('click', e => {
  const btn = e.target.closest('button[data-sort]');
  if (!btn) return;
  $$('#sortTabs button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  state.sort = btn.dataset.sort;
  loadList();
});

/* ---------------- 板块切换（视频 / 文章 / 图片） ---------------- */
const SECTION_UI = {
  videos:   { label: '上传视频', placeholder: '搜索视频、简介、上传者…' },
  articles: { label: '发布文章', placeholder: '搜索文章 / 小说、内容、发布者…' },
  images:   { label: '上传图片', placeholder: '搜索图片、说明、上传者…' },
};

function updateSectionUI() {
  const ui = SECTION_UI[state.section];
  $('#uploadLabel').textContent = ui.label;
  searchInput.placeholder = ui.placeholder;
  // 「导入小说」只在文章板块显示
  $('#btnNovelImport').hidden = state.section !== 'articles';
}

$('#segTabs').addEventListener('click', e => {
  const btn = e.target.closest('button[data-seg]');
  if (!btn || btn.dataset.seg === state.section) return;
  $$('#segTabs button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  state.section = btn.dataset.seg;
  updateSectionUI();
  loadList();
});

/* ---------------- 弹窗通用关闭 ---------------- */
$$('.modal').forEach(modal => {
  modal.addEventListener('click', e => {
    if (!e.target.hasAttribute('data-close')) return;
    if (modal.id === 'playerModal') closePlayer();
    else if (modal.id === 'uploadModal') closeUpload();
    else if (modal.id === 'adminModal') {
      adminModal.hidden = true;
      document.body.style.overflow = '';
    }
    else if (modal.id === 'articleModal') closeArticle();
    else if (modal.id === 'novelModal') closeNovel();
    else if (modal.id === 'novelImportModal') closeNovelImport();
    else if (modal.id === 'composeModal') closeCompose();
    else if (modal.id === 'imageModal') closeImageViewer();
    else if (modal.id === 'imageUploadModal') closeImageUpload();
  });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('#playerModal').hidden) closePlayer();
  else if (!$('#uploadModal').hidden) closeUpload();
  else if (!$('#adminModal').hidden) {
    adminModal.hidden = true;
    document.body.style.overflow = '';
  }
  else if (!$('#articleModal').hidden) closeArticle();
  else if (!$('#novelModal').hidden) closeNovel();
  else if (!$('#novelImportModal').hidden) closeNovelImport();
  else if (!$('#composeModal').hidden) closeCompose();
  else if (!$('#imageModal').hidden) closeImageViewer();
  else if (!$('#imageUploadModal').hidden) closeImageUpload();
});

$('#btnUpload').addEventListener('click', () => {
  if (state.section === 'articles') openCompose();
  else if (state.section === 'images') openImageUpload();
  else openUpload();
});

$('#btnNovelImport').addEventListener('click', openNovelImport);

/* ---------------- 启动 ---------------- */
updateSectionUI();
loadList();
