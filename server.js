#!/usr/bin/env node
/**
 * 发布站 —— 局域网视频 / 文章 / 图片发布站
 * 零依赖 Node.js 服务器：
 *   - 视频：HTTP Range 流媒体（边下边播、可拖进度、原画不转码）
 *   - 文章：独立板块，站内撰写发布 / 阅读，支持导入 .md、.txt
 *   - 图片：独立板块，批量上传 / 画廊浏览，支持导入常见图片格式
 *   - 搜索 / 排序 / 浏览量
 *   - 任何人可上传（上传时浏览器自动截取缩略图）
 *   - 启动时自动把本目录下已有视频导入片库
 *
 * 启动： node server.js        （或双击 start.bat）
 * 端口： 默认 8899，可用环境变量 PORT 修改
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

/* ------------------------------------------------------------------ */
/* 基本配置                                                             */
/* ------------------------------------------------------------------ */
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const VIDEOS_DIR = path.join(ROOT, 'videos');   // 上传的视频存放处
const THUMBS_DIR = path.join(ROOT, 'thumbs');   // 缩略图存放处
const ARTICLES_DIR = path.join(ROOT, 'articles'); // 文章板块：站内发布的文章 & 待导入的 .md/.txt
const IMAGES_DIR = path.join(ROOT, 'images');     // 图片板块：上传的图片存放处
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || 8899);
const SITE_NAME = '发布站';

// 支持的视频扩展名（导入扫描 + 上传白名单）
const VIDEO_EXTS = new Set([
  '.mp4', '.m4v', '.webm', '.ogv', '.ogg', '.mov', '.mkv', '.avi',
  '.flv', '.ts', '.wmv', '.mpg', '.mpeg', '.3gp', '.m2ts',
]);

// 文章板块支持的文本扩展名（导入扫描）
const ARTICLE_EXTS = new Set(['.md', '.markdown', '.txt']);
const MAX_ARTICLE_SIZE = 300 * 1024; // 单篇正文上限（字节），足够长文

// 图片板块：上传白名单（导入扫描）与单图大小上限
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif']);
const MAX_IMAGE_SIZE = 50 * 1024 * 1024; // 50MB

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.ogv': 'video/ogg', '.ogg': 'video/ogg',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.flv': 'video/x-flv',
  '.ts': 'video/mp2t', '.wmv': 'video/x-ms-wmv', '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg', '.3gp': 'video/3gpp', '.m2ts': 'video/mp2t',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
};

/* ------------------------------------------------------------------ */
/* 目录与数据库                                                         */
/* ------------------------------------------------------------------ */
for (const d of [PUBLIC_DIR, VIDEOS_DIR, THUMBS_DIR, ARTICLES_DIR, IMAGES_DIR, DATA_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

let db = { videos: [], articles: [], images: [], novels: [] };
try {
  db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  if (!Array.isArray(db.videos)) db.videos = [];
  if (!Array.isArray(db.articles)) db.articles = [];
  if (!Array.isArray(db.images)) db.images = [];
  if (!Array.isArray(db.novels)) db.novels = [];
} catch { /* 首次运行没有数据库文件 */ }

function saveDb() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* ------------------------------------------------------------------ */
/* 管理员密钥：优先环境变量 ADMIN_KEY，否则自动生成，保存在 data/admin.key */
/* ------------------------------------------------------------------ */
const ADMIN_KEY_FILE = path.join(DATA_DIR, 'admin.key');
const ADMIN_KEY = process.env.ADMIN_KEY
  || (() => {
    try { return fs.readFileSync(ADMIN_KEY_FILE, 'utf8').trim() || null; } catch { return null; }
  })()
  || (() => {
    const k = crypto.randomBytes(4).toString('hex').toUpperCase(); // 8 位，方便手输
    try { fs.writeFileSync(ADMIN_KEY_FILE, k); } catch { /* 只显示在终端也可用 */ }
    return k;
  })();

function isAdminReq(req) {
  const key = String(req.headers['x-admin-key'] || '').trim();
  if (!key || !ADMIN_KEY) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(ADMIN_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function newId() {
  return Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
}

function fmtBytes(n) { return n; }

/* ------------------------------------------------------------------ */
/* 启动时自动导入目录里已有的视频                                       */
/* ------------------------------------------------------------------ */
function scanAndImport() {
  const known = new Set(db.videos.map(v => v.filePath));
  let imported = 0;

  (function walk(dir, depth) {
    if (depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name.startsWith('$')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (['videos', 'thumbs', 'articles', 'images', 'data', 'public', 'node_modules'].includes(ent.name)) continue;
        walk(full, depth + 1);
      } else if (VIDEO_EXTS.has(path.extname(ent.name).toLowerCase())) {
        if (known.has(full)) continue;
        let stat;
        try { stat = fs.statSync(full); } catch { continue; }
        db.videos.push({
          id: newId(),
          title: path.basename(ent.name, path.extname(ent.name)),
          desc: '',
          origName: ent.name,
          filePath: full,
          size: stat.size,
          duration: null,
          uploader: '本地导入',
          uploadedAt: stat.mtimeMs,
          views: 0,
          hasThumb: false,
        });
        known.add(full);
        imported++;
      }
    }
  })(ROOT, 0);

  const arts = scanAndImportArticles();
  const imgs = scanAndImportImages();
  const nvs = scanAndImportNovels();

  if (imported > 0 || arts > 0 || imgs > 0 || nvs.chapters > 0) {
    saveDb();
    if (imported > 0) console.log(`[导入] 新导入 ${imported} 个本地视频文件`);
    if (arts > 0) console.log(`[导入] 新导入 ${arts} 篇本地文章（articles 文件夹里的 .md/.txt）`);
    if (imgs > 0) console.log(`[导入] 新导入 ${imgs} 张本地图片（images 文件夹）`);
    if (nvs.chapters > 0) {
      console.log(`[导入] 新导入 ${nvs.novels} 部小说、共 ${nvs.chapters} 章（articles 里的小说文件夹）`);
    }
  }
  return { videos: imported, articles: arts, images: imgs, novels: nvs.novels, novelChapters: nvs.chapters };
}

/* 扫描 images/ 文件夹，把里面的图片导入图片库 */
function scanAndImportImages() {
  const known = new Set(db.images.map(i => i.filePath));
  let imported = 0;

  let entries;
  try { entries = fs.readdirSync(IMAGES_DIR, { withFileTypes: true }); } catch { return 0; }
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || ent.name.startsWith('$')) continue;
    if (!IMAGE_EXTS.has(path.extname(ent.name).toLowerCase())) continue;
    const full = path.join(IMAGES_DIR, ent.name);
    if (known.has(full)) continue;
    let stat;
    try {
      stat = fs.statSync(full);
      if (stat.size > MAX_IMAGE_SIZE) continue;
    } catch { continue; }
    db.images.push({
      id: newId(),
      title: path.basename(ent.name, path.extname(ent.name)),
      desc: '',
      origName: ent.name,
      filePath: full,
      size: stat.size,
      width: null,
      height: null,
      uploader: '本地导入',
      uploadedAt: stat.mtimeMs,
      views: 0,
      hasThumb: false,
    });
    known.add(full);
    imported++;
  }
  return imported;
}

/* ------------------------------------------------------------------ */
/* 扫描 articles/ 文件夹，把里面的 .md / .txt 导入文章库                 */
/* ------------------------------------------------------------------ */
function scanAndImportArticles() {
  const known = new Set(db.articles.map(a => a.filePath));
  let imported = 0;

  let entries;
  try { entries = fs.readdirSync(ARTICLES_DIR, { withFileTypes: true }); } catch { return 0; }
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.') || ent.name.startsWith('$')) continue;
    if (!ARTICLE_EXTS.has(path.extname(ent.name).toLowerCase())) continue;
    const full = path.join(ARTICLES_DIR, ent.name);
    if (known.has(full)) continue;
    let stat, content;
    try {
      stat = fs.statSync(full);
      if (stat.size > MAX_ARTICLE_SIZE) continue;
      content = fs.readFileSync(full, 'utf8');
    } catch { continue; }
    db.articles.push({
      id: newId(),
      title: path.basename(ent.name, path.extname(ent.name)),
      excerpt: makeExcerpt(content),
      filePath: full,
      size: stat.size,
      words: countWords(content),
      uploader: '本地导入',
      uploadedAt: stat.mtimeMs,
      views: 0,
    });
    known.add(full);
    imported++;
  }
  return imported;
}

/* 文章工具：生成摘要与统计字数 */
function makeExcerpt(text, n = 140) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_\[\]()!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > n ? plain.slice(0, n) + '…' : plain;
}

function countWords(text) {
  return String(text || '').replace(/\s/g, '').length;
}

/* ------------------------------------------------------------------ */
/* 小说扫描：articles/ 下的子文件夹视为一部小说（书）                     */
/*   articles/小说名/卷文件夹/章节.md   → 子文件夹就是「卷」              */
/*   articles/小说名/*.md              → 散文件归入「正文」卷（排在最前）  */
/*   兼容 01_第一卷_xxx、第001章_xxx 这类零填充编号（自然排序）            */
/* ------------------------------------------------------------------ */
/* 自然排序：把字符串切成 数字/非数字 片段比较，数字段按数值比较
   保证 第2章 < 第10章、第001章 < 第002章、01_第一卷 < 02_第二卷 */
function naturalCmp(a, b) {
  const ax = String(a).match(/\d+|\D+/g) || [];
  const bx = String(b).match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.max(ax.length, bx.length); i++) {
    const x = ax[i], y = bx[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const bothNum = /^\d/.test(x) && /^\d/.test(y);
    if (bothNum) {
      const nx = Number(x), ny = Number(y);
      if (nx !== ny) return nx - ny;
      if (x !== y) return x < y ? -1 : 1;   // 001 与 1 数值相同，按原样稳定排序
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/* 展示名：去掉开头的数字编号前缀（01_第一卷 → 第一卷），下划线换成空格 */
function prettyName(name, stripLeadingNum = true) {
  let s = String(name);
  if (stripLeadingNum) s = s.replace(/^\d+[_\s.-]+/, '');
  return s.replace(/[_]+/g, ' ').trim() || String(name);
}

/* 从章节正文里提取第一个 # 标题，失败则用文件名 */
function extractChapterTitle(content, fallback) {
  const m = /^[ \t]*#{1,4}[ \t]+(.+?)[ \t]*$/m.exec(String(content || ''));
  let t = m ? m[1].replace(/[#*`]/g, '').trim() : '';
  if (!t) t = fallback;
  return t.slice(0, 120);
}

/* 收集一个卷文件夹里的章节文件（递归，按自然排序） */
function collectChapterFiles(dir, relPrefix, depth) {
  const found = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
    const full = path.join(dir, e.name);
    const rel = relPrefix ? relPrefix + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (depth < 3) found.push(...collectChapterFiles(full, rel, depth + 1));
      continue;
    }
    if (!ARTICLE_EXTS.has(path.extname(e.name).toLowerCase())) continue;
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    if (stat.size > MAX_ARTICLE_SIZE) continue;
    found.push({
      sortKey: rel,
      filePath: full,
      fileName: e.name,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
  }
  found.sort((a, b) => naturalCmp(a.sortKey, b.sortKey));
  return found;
}

/* 读取/组装单章信息；oldChapter 未变化时直接复用旧数据避免重复读文件 */
function buildChapterInfo(file, oldChapter) {
  const fallbackTitle = prettyName(path.basename(file.fileName, path.extname(file.fileName)), false);
  if (oldChapter
    && oldChapter.size === file.size
    && oldChapter.mtimeMs === file.mtimeMs) {
    return { ...oldChapter, filePath: file.filePath };
  }
  let content = '';
  try { content = fs.readFileSync(file.filePath, 'utf8'); } catch { /* 读不到就当空文 */ }
  return {
    title: extractChapterTitle(content, fallbackTitle),
    filePath: file.filePath,
    size: file.size,
    mtimeMs: file.mtimeMs,
    words: countWords(content),
    excerpt: makeExcerpt(content, 60),
  };
}

/* 分析一个小说文件夹，返回卷数组；不含任何章节文件则返回 null */
function buildNovelTree(novelDir) {
  let entries;
  try { entries = fs.readdirSync(novelDir, { withFileTypes: true }); } catch { return null; }

  const loose = [];      // 直接放在小说目录下的章节文件
  const vols = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
    const full = path.join(novelDir, e.name);
    if (e.isDirectory()) {
      const files = collectChapterFiles(full, '', 0);
      if (files.length) {
        vols.push({ sortKey: e.name, name: prettyName(e.name) || e.name, files });
      }
    } else if (e.isFile() && ARTICLE_EXTS.has(path.extname(e.name).toLowerCase())) {
      try {
        const stat = fs.statSync(full);
        if (stat.size <= MAX_ARTICLE_SIZE) {
          loose.push({ sortKey: e.name, filePath: full, fileName: e.name, size: stat.size, mtimeMs: stat.mtimeMs });
        }
      } catch { /* 忽略 */ }
    }
  }
  loose.sort((a, b) => naturalCmp(a.sortKey, b.sortKey));
  vols.sort((a, b) => naturalCmp(a.sortKey, b.sortKey));

  const tree = [];
  if (loose.length) tree.push({ name: '正文', files: loose });
  tree.push(...vols);
  return tree.length ? tree : null;
}

/* 把识别出的小说写入 db.novels（增量更新：保留已有章节的 id） */
function scanAndImportNovels() {
  if (!Array.isArray(db.novels)) db.novels = [];
  let newNovels = 0, newChapters = 0;
  let changed = false;

  let entries;
  try { entries = fs.readdirSync(ARTICLES_DIR, { withFileTypes: true }); } catch { return { novels: 0, chapters: 0 }; }

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name.startsWith('$')) continue;
    const dirPath = path.join(ARTICLES_DIR, ent.name);
    const tree = buildNovelTree(dirPath);
    if (!tree) continue;               // 没有任何 .md/.txt，不算小说

    let novel = db.novels.find(n => n.dirPath === dirPath);
    if (!novel) {
      let mtime = Date.now();
      try { mtime = fs.statSync(dirPath).mtimeMs; } catch { /* 用当前时间 */ }
      novel = {
        id: newId(),
        title: prettyName(ent.name) || ent.name,
        desc: '',
        uploader: '本地导入',
        uploadedAt: mtime,
        views: 0,
        dirPath,
        volumes: [],
        chapterCount: 0,
        totalWords: 0,
      };
      db.novels.push(novel);
      newNovels++;
      changed = true;
    }

    /* 旧章节按 filePath 建索引，重建卷/章树时沿用旧 id（含 mtime 缓存） */
    const oldChapters = new Map();
    for (const v of novel.volumes || []) {
      for (const c of v.chapters || []) oldChapters.set(c.filePath, c);
    }

    const usedVolNames = new Set();
    novel.volumes = tree.map(vol => {
      let name = vol.name;
      if (usedVolNames.has(name)) {
        let i = 2;
        while (usedVolNames.has(name + ' (' + i + ')')) i++;
        name = name + ' (' + i + ')';
      }
      usedVolNames.add(name);
      return {
        name,
        chapters: vol.files.map(f => {
          const old = oldChapters.get(f.filePath);
          const info = buildChapterInfo(f, old);
          if (!old) newChapters++;
          return {
            id: old ? old.id : newId(),
            title: info.title,
            filePath: info.filePath,
            size: info.size,
            mtimeMs: info.mtimeMs,
            words: info.words,
            excerpt: info.excerpt,
          };
        }),
      };
    });

    novel.chapterCount = novel.volumes.reduce((s, v) => s + v.chapters.length, 0);
    novel.totalWords = novel.volumes.reduce(
      (s, v) => s + v.chapters.reduce((s2, c) => s2 + (c.words || 0), 0), 0);
    changed = true;
  }

  if (changed) return { novels: newNovels, chapters: newChapters };
  return { novels: 0, chapters: 0 };
}

function serializeNovel(n, withTree = false) {
  const s = {
    id: n.id,
    title: n.title,
    desc: n.desc || '',
    uploader: n.uploader,
    uploadedAt: n.uploadedAt,
    views: n.views || 0,
    volumeCount: (n.volumes || []).length,
    chapterCount: n.chapterCount || 0,
    totalWords: n.totalWords || 0,
  };
  if (withTree) {
    s.volumes = (n.volumes || []).map(v => ({
      name: v.name,
      chapters: (v.chapters || []).map(c => ({
        id: c.id, title: c.title, words: c.words || 0,
      })),
    }));
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* HTTP 工具                                                           */
/* ------------------------------------------------------------------ */
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, code, msg) { sendJson(res, code, { error: msg }); }

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { sendError(res, 403, '禁止访问'); return; }

  let stat;
  try { stat = fs.statSync(file); } catch { sendError(res, 404, '未找到 ' + rel); return; }
  if (stat.isDirectory()) { sendError(res, 404, '未找到 ' + rel); return; }

  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------ */
/* 流媒体 / 图片文件：支持 Range 的播放与查看（核心！）                   */
/* ------------------------------------------------------------------ */
function findMedia(id) {
  return db.videos.find(x => x.id === id) || db.images.find(x => x.id === id);
}

function serveMedia(req, res, id) {
  const v = findMedia(id);
  if (!v) { sendError(res, 404, '文件不存在'); return; }

  let stat;
  try { stat = fs.statSync(v.filePath); } catch {
    sendError(res, 404, '文件已丢失（可能被移动或删除）');
    return;
  }
  const size = stat.size;
  const type = MIME[path.extname(v.filePath).toLowerCase()] || 'video/mp4';

  const commonHeaders = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };

  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    let start, end;
    if (!m || (m[1] === '' && m[2] === '')) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    if (m[1] === '') {           // bytes=-N 后缀区间
      const n = Math.min(Number(m[2]), size);
      start = size - n; end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    }
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...commonHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') { res.end(); return; }
    const rs = fs.createReadStream(v.filePath, { start, end });
    rs.on('error', () => res.destroy());
    req.on('close', () => rs.destroy());
    rs.pipe(res);
  } else {
    res.writeHead(200, { ...commonHeaders, 'Content-Length': size });
    if (req.method === 'HEAD') { res.end(); return; }
    const rs = fs.createReadStream(v.filePath);
    rs.on('error', () => res.destroy());
    req.on('close', () => rs.destroy());
    rs.pipe(res);
  }
}

/* 缩略图：没有真实缩略图时动态生成一张带首字的渐变 SVG */
function serveThumb(res, id) {
  const v = findMedia(id);
  const jpg = path.join(THUMBS_DIR, id + '.jpg');
  if (fs.existsSync(jpg)) {
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' });
    fs.createReadStream(jpg).pipe(res);
    return;
  }
  const title = v ? v.title : '?';
  const ch = (title.trim()[0] || '影').toUpperCase();
  const palette = [
    ['#0ea5e9', '#6366f1'], ['#f43f5e', '#f97316'], ['#10b981', '#0ea5e9'],
    ['#8b5cf6', '#ec4899'], ['#f59e0b', '#ef4444'], ['#06b6d4', '#3b82f6'],
  ];
  const [c1, c2] = palette[crypto.randomBytes(1)[0] % palette.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
<rect width="480" height="270" fill="url(#g)"/>
<text x="50%" y="54%" font-size="120" font-family="'Microsoft YaHei',sans-serif" font-weight="700"
 fill="rgba(255,255,255,.92)" text-anchor="middle" dominant-baseline="middle">${escapeXml(ch)}</text>
</svg>`;
  res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'max-age=3600' });
  res.end(svg);
}

function escapeXml(s) {
  return s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

/* ------------------------------------------------------------------ */
/* 接收上传（裸流，前端直接 send(File)，支持超大文件）                   */
/* ------------------------------------------------------------------ */
function safeExt(name) {
  const ext = path.extname(name || '').toLowerCase();
  return VIDEO_EXTS.has(ext) ? ext : '';
}

function handleUpload(req, res, q) {
  const origName = (q.get('filename') || '').trim();
  const ext = safeExt(origName);
  if (!ext) { sendError(res, 400, '请上传视频文件（mp4/webm/mov/mkv 等）'); return; }

  const id = newId();
  const finalPath = path.join(VIDEOS_DIR, id + ext);
  const tmpPath = finalPath + '.part';
  const ws = fs.createWriteStream(tmpPath);
  let failed = false;

  req.on('error', () => { failed = true; ws.destroy(); try { fs.unlinkSync(tmpPath); } catch {} });
  ws.on('error', () => { failed = true; });

  req.pipe(ws);
  ws.on('finish', () => {
    if (failed) return;
    let size = 0;
    try { size = fs.statSync(tmpPath).size; fs.renameSync(tmpPath, finalPath); } catch (e) {
      sendError(res, 500, '保存文件失败: ' + e.message); return;
    }
    const duration = Number(q.get('duration')) || null;
    const entry = {
      id,
      title: (q.get('title') || '').trim() || path.basename(origName, ext),
      desc: (q.get('desc') || '').trim(),
      origName,
      filePath: finalPath,
      size,
      duration,
      uploader: (q.get('by') || '').trim() || '匿名',
      uploadedAt: Date.now(),
      views: 0,
      hasThumb: false,
    };
    db.videos.unshift(entry);
    saveDb();
    sendJson(res, 200, serialize(entry));
  });
  ws.on('error', () => { if (!res.headersSent) sendError(res, 500, '写入失败'); });
}

/* ------------------------------------------------------------------ */
/* 图片上传（同样裸流直存，前端会顺带传一张压缩缩略图）                   */
/* ------------------------------------------------------------------ */
function handleImageUpload(req, res, q) {
  const origName = (q.get('filename') || '').trim();
  const ext = path.extname(origName).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) { sendError(res, 400, '请上传图片文件（jpg/png/gif/webp 等）'); return; }

  const id = newId();
  const finalPath = path.join(IMAGES_DIR, id + ext);
  const tmpPath = finalPath + '.part';
  const ws = fs.createWriteStream(tmpPath);
  let failed = false;

  req.on('error', () => { failed = true; ws.destroy(); try { fs.unlinkSync(tmpPath); } catch {} });
  ws.on('error', () => { failed = true; });

  req.pipe(ws);
  ws.on('finish', () => {
    if (failed) return;
    let size = 0;
    try { size = fs.statSync(tmpPath).size; fs.renameSync(tmpPath, finalPath); } catch (e) {
      sendError(res, 500, '保存文件失败: ' + e.message); return;
    }
    if (size > MAX_IMAGE_SIZE) {
      try { fs.unlinkSync(finalPath); } catch {}
      sendError(res, 413, '图片过大（上限 50MB）'); return;
    }
    const entry = {
      id,
      title: (q.get('title') || '').trim() || path.basename(origName, ext),
      desc: (q.get('desc') || '').trim(),
      origName,
      filePath: finalPath,
      size,
      width: Number(q.get('width')) || null,
      height: Number(q.get('height')) || null,
      uploader: (q.get('by') || '').trim() || '匿名',
      uploadedAt: Date.now(),
      views: 0,
      hasThumb: false,
    };
    db.images.unshift(entry);
    saveDb();
    sendJson(res, 200, serializeImage(entry));
  });
  ws.on('error', () => { if (!res.headersSent) sendError(res, 500, '写入失败'); });
}

/* ------------------------------------------------------------------ */
/* 序列化输出                                                           */
/* ------------------------------------------------------------------ */
function serialize(v) {
  return {
    id: v.id,
    title: v.title,
    desc: v.desc || '',
    uploader: v.uploader,
    uploadedAt: v.uploadedAt,
    views: v.views || 0,
    size: v.size,
    duration: v.duration,
    ext: path.extname(v.filePath).replace('.', ''),
    hasThumb: !!v.hasThumb,
  };
}

/* 读取 JSON body（带大小上限，超限自动断开） */
function readJsonBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => {
      body += c;
      if (body.length > limit) { req.destroy(); reject(new Error('body too large')); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function serializeArticle(a) {
  return {
    id: a.id,
    title: a.title,
    excerpt: a.excerpt || '',
    uploader: a.uploader,
    uploadedAt: a.uploadedAt,
    views: a.views || 0,
    size: a.size || 0,
    words: a.words || 0,
  };
}

function serializeImage(im) {
  return {
    id: im.id,
    title: im.title,
    desc: im.desc || '',
    uploader: im.uploader,
    uploadedAt: im.uploadedAt,
    views: im.views || 0,
    size: im.size,
    width: im.width || null,
    height: im.height || null,
    ext: path.extname(im.filePath).replace('.', ''),
    hasThumb: !!im.hasThumb,
  };
}

/* 文件名清洗：去掉 Windows 非法字符，防止路径穿越 */
function sanitizeName(s, max = 80) {
  let n = String(s || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return n.slice(0, max);
}

/* ------------------------------------------------------------------ */
/* 路由                                                                */
/* ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, 'http://x'); }
  catch { sendError(res, 400, '错误的请求'); return; }   // 防止未编码的中文等非法 URL 打挂进程
  const p = u.pathname;
  const q = u.searchParams;

  // ---------- 视频流 / 缩略图 ----------
  let m;
  if ((m = p.match(/^\/file\/([\w-]+)$/))) return serveMedia(req, res, m[1]);
  if ((m = p.match(/^\/thumb\/([\w-]+)$/))) return serveThumb(res, m[1]);

  // ---------- API ----------
  if (p === '/api/videos' && req.method === 'GET') {
    const kw = (q.get('q') || '').trim().toLowerCase();
    const sort = q.get('sort') || 'new';
    let list = db.videos.slice();
    if (kw) {
      list = list.filter(v =>
        [v.title, v.desc, v.uploader, v.origName]
          .join('\n').toLowerCase().includes(kw));
    }
    if (sort === 'hot') list.sort((a, b) => (b.views || 0) - (a.views || 0));
    else if (sort === 'size') list.sort((a, b) => (b.size || 0) - (a.size || 0));
    else list.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
    sendJson(res, 200, { total: list.length, videos: list.slice(0, 500).map(serialize) });
    return;
  }

  if (p === '/api/upload' && req.method === 'POST') return handleUpload(req, res, q);

  if ((m = p.match(/^\/api\/upload\/([\w-]+)\/thumb$/)) && req.method === 'POST') {
    const id = m[1];
    const v = findMedia(id);   // 视频和图片共用缩略图机制
    if (!v) { sendError(res, 404, '文件不存在'); return; }
    const ws = fs.createWriteStream(path.join(THUMBS_DIR, id + '.jpg'));
    req.pipe(ws);
    ws.on('finish', () => { v.hasThumb = true; saveDb(); sendJson(res, 200, { ok: true }); });
    ws.on('error', () => sendError(res, 500, '缩略图保存失败'));
    return;
  }

  if ((m = p.match(/^\/api\/videos\/([\w-]+)\/view$/)) && req.method === 'POST') {
    const v = db.videos.find(x => x.id === m[1]);
    if (!v) { sendError(res, 404, '视频不存在'); return; }
    v.views = (v.views || 0) + 1;
    saveDb();
    sendJson(res, 200, { views: v.views });
    return;
  }

  if ((m = p.match(/^\/api\/videos\/([\w-]+)$/)) && req.method === 'DELETE') {
    const v = db.videos.find(x => x.id === m[1]);
    if (!v) { sendError(res, 404, '视频不存在'); return; }
    const isOwner = (q.get('by') || '').trim().toLowerCase() === String(v.uploader).trim().toLowerCase();
    if (!isAdminReq(req) && !isOwner) {
      sendError(res, 403, '只能由上传者本人或管理员删除');
      return;
    }
    for (const f of [v.filePath, path.join(THUMBS_DIR, v.id + '.jpg')]) {
      try { fs.unlinkSync(f); } catch { /* 文件可能本就不存在 */ }
    }
    db.videos = db.videos.filter(x => x.id !== v.id);
    saveDb();
    sendJson(res, 200, { ok: true });
    return;
  }

  /* 管理员/本人编辑标题与文案 */
  if ((m = p.match(/^\/api\/videos\/([\w-]+)$/)) && req.method === 'PATCH') {
    const v = db.videos.find(x => x.id === m[1]);
    if (!v) { sendError(res, 404, '视频不存在'); return; }

    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let data = {};
      try { data = JSON.parse(body || '{}'); } catch { /* 忽略空 body */ }
      const isOwner = (q.get('by') || '').trim().toLowerCase() === String(v.uploader).trim().toLowerCase();
      if (!isAdminReq(req) && !isOwner) {
        sendError(res, 403, '需要管理员密钥或上传者本人才能修改');
        return;
      }
      if (typeof data.title === 'string' && data.title.trim()) v.title = data.title.trim().slice(0, 100);
      if (typeof data.desc === 'string') v.desc = data.desc.trim().slice(0, 500);
      saveDb();
      sendJson(res, 200, serialize(v));
    });
    return;
  }

  /* ---------------- 文章 API ---------------- */
  if (p === '/api/articles' && req.method === 'GET') {
    const kw = (q.get('q') || '').trim().toLowerCase();
    const sort = q.get('sort') || 'new';
    let list = db.articles.slice();
    if (kw) {
      list = list.filter(a =>
        [a.title, a.excerpt, a.uploader].join('\n').toLowerCase().includes(kw));
    }
    if (sort === 'hot') list.sort((a, b) => (b.views || 0) - (a.views || 0));
    else list.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
    sendJson(res, 200, { total: list.length, articles: list.slice(0, 500).map(serializeArticle) });
    return;
  }

  if (p === '/api/articles' && req.method === 'POST') {
    let data;
    try { data = await readJsonBody(req, MAX_ARTICLE_SIZE + 100 * 1024); }
    catch { sendError(res, 413, '文章内容过大（上限约 300KB 文本）'); return; }
    const title = String(data.title || '').trim().slice(0, 100);
    const content = String(data.content || '').replace(/\r\n?/g, '\n');
    if (!title) { sendError(res, 400, '请填写文章标题'); return; }
    if (!content.trim()) { sendError(res, 400, '文章内容不能为空'); return; }
    if (Buffer.byteLength(content, 'utf8') > MAX_ARTICLE_SIZE) {
      sendError(res, 413, '文章内容过大（上限约 300KB 文本）'); return;
    }

    const id = newId();
    const filePath = path.join(ARTICLES_DIR, id + '.md');
    try { fs.writeFileSync(filePath, content, 'utf8'); } catch (e) {
      sendError(res, 500, '保存文章失败: ' + e.message); return;
    }
    const entry = {
      id,
      title,
      excerpt: makeExcerpt(content),
      filePath,
      size: Buffer.byteLength(content, 'utf8'),
      words: countWords(content),
      uploader: (String(data.by || '').trim() || '匿名').slice(0, 30),
      uploadedAt: Date.now(),
      views: 0,
    };
    db.articles.unshift(entry);
    saveDb();
    sendJson(res, 200, serializeArticle(entry));
    return;
  }

  if ((m = p.match(/^\/api\/articles\/([\w-]+)$/)) && req.method === 'GET') {
    const a = db.articles.find(x => x.id === m[1]);
    if (!a) { sendError(res, 404, '文章不存在'); return; }
    let content = '';
    try { content = fs.readFileSync(a.filePath, 'utf8'); } catch { /* 正文文件丢失则显示为空 */ }
    sendJson(res, 200, { ...serializeArticle(a), content });
    return;
  }

  if ((m = p.match(/^\/api\/articles\/([\w-]+)\/view$/)) && req.method === 'POST') {
    const a = db.articles.find(x => x.id === m[1]);
    if (!a) { sendError(res, 404, '文章不存在'); return; }
    a.views = (a.views || 0) + 1;
    saveDb();
    sendJson(res, 200, { views: a.views });
    return;
  }

  if ((m = p.match(/^\/api\/articles\/([\w-]+)$/)) && req.method === 'PATCH') {
    const a = db.articles.find(x => x.id === m[1]);
    if (!a) { sendError(res, 404, '文章不存在'); return; }
    let data;
    try { data = await readJsonBody(req, MAX_ARTICLE_SIZE + 100 * 1024); }
    catch { sendError(res, 413, '文章内容过大'); return; }
    const isOwner = (q.get('by') || '').trim().toLowerCase() === String(a.uploader).trim().toLowerCase();
    if (!isAdminReq(req) && !isOwner) {
      sendError(res, 403, '需要管理员密钥或发布者本人才能修改');
      return;
    }
    if (typeof data.title === 'string' && data.title.trim()) a.title = data.title.trim().slice(0, 100);
    if (typeof data.content === 'string') {
      const content = data.content.replace(/\r\n?/g, '\n');
      if (Buffer.byteLength(content, 'utf8') > MAX_ARTICLE_SIZE) { sendError(res, 413, '文章内容过大'); return; }
      if (!content.trim()) { sendError(res, 400, '文章内容不能为空'); return; }
      try { fs.writeFileSync(a.filePath, content, 'utf8'); } catch (e) {
        sendError(res, 500, '保存文章失败: ' + e.message); return;
      }
      a.excerpt = makeExcerpt(content);
      a.words = countWords(content);
      a.size = Buffer.byteLength(content, 'utf8');
    }
    saveDb();
    sendJson(res, 200, serializeArticle(a));
    return;
  }

  if ((m = p.match(/^\/api\/articles\/([\w-]+)$/)) && req.method === 'DELETE') {
    const a = db.articles.find(x => x.id === m[1]);
    if (!a) { sendError(res, 404, '文章不存在'); return; }
    const isOwner = (q.get('by') || '').trim().toLowerCase() === String(a.uploader).trim().toLowerCase();
    if (!isAdminReq(req) && !isOwner) {
      sendError(res, 403, '只能由发布者本人或管理员删除');
      return;
    }
    try { fs.unlinkSync(a.filePath); } catch { /* 文件可能本就不存在 */ }
    db.articles = db.articles.filter(x => x.id !== a.id);
    saveDb();
    sendJson(res, 200, { ok: true });
    return;
  }

  /* ---------------- 小说 API ---------------- */
  if (p === '/api/novels' && req.method === 'GET') {
    const kw = (q.get('q') || '').trim().toLowerCase();
    const sort = q.get('sort') || 'new';
    let list = db.novels.slice();
    if (kw) {
      list = list.filter(n =>
        [n.title, n.desc, n.uploader].join('\n').toLowerCase().includes(kw));
    }
    if (sort === 'hot') list.sort((a, b) => (b.views || 0) - (a.views || 0));
    else list.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
    sendJson(res, 200, { total: list.length, novels: list.slice(0, 500).map(n => serializeNovel(n)) });
    return;
  }

  /* 浏览器文件夹批量导入：把选中的小说文件夹写入 articles/ 并按扫描规则入库
     body: { title, by, files: [{ rel: '卷文件夹/章节.md', content }] } */
  if (p === '/api/novels/import' && req.method === 'POST') {
    let data;
    try { data = await readJsonBody(req, 120 * 1024 * 1024); }
    catch { sendError(res, 413, '小说内容过大（单次导入上限约 120MB 文本）'); return; }

    const by = (String(data.by || '').trim() || '匿名').slice(0, 30);
    const baseTitle = sanitizeName(String(data.title || ''), 80);
    const filesIn = Array.isArray(data.files) ? data.files : [];
    if (!baseTitle) { sendError(res, 400, '缺少小说名'); return; }
    if (!filesIn.length) { sendError(res, 400, '没有可导入的章节文件'); return; }

    /* 目标目录重名时自动加后缀，避免和已有小说混在一起 */
    let dirName = baseTitle;
    let bookDir = path.join(ARTICLES_DIR, dirName);
    for (let i = 2; fs.existsSync(bookDir); i++) {
      dirName = baseTitle + ' (' + i + ')';
      bookDir = path.join(ARTICLES_DIR, dirName);
    }
    fs.mkdirSync(bookDir, { recursive: true });

    const volDirs = new Map();
    let written = 0;
    const skipped = [];
    for (const f of filesIn) {
      const content = String(f.content ?? '');
      const rel = String(f.rel || '');
      if (!content.trim()) { skipped.push(rel); continue; }
      if (Buffer.byteLength(content, 'utf8') > MAX_ARTICLE_SIZE) { skipped.push(rel); continue; }

      const segs = rel.split('/').filter(Boolean).map(s => sanitizeName(s, 80));
      if (!segs.length) { skipped.push(rel); continue; }
      /* rel 的最后一段是章节文件，倒数第二段是卷文件夹；只有一层则散放在小说目录（正文卷） */
      const stem = segs[segs.length - 1].replace(/\.(md|markdown|txt)$/i, '') || '未命名章节';
      const volName = segs.length >= 2 ? segs[segs.length - 2] : '';

      let targetDir = bookDir;
      if (volName) {
        if (!volDirs.has(volName)) {
          const vd = path.join(bookDir, volName);
          fs.mkdirSync(vd, { recursive: true });
          volDirs.set(volName, vd);
        }
        targetDir = volDirs.get(volName);
      }

      /* 同卷同名去重（不同来源路径可能撞名） */
      let finalPath = path.join(targetDir, stem + '.md');
      for (let i = 2; fs.existsSync(finalPath); i++) {
        finalPath = path.join(targetDir, stem + ' (' + i + ').md');
      }
      try {
        fs.writeFileSync(finalPath, content, 'utf8');
        written++;
      } catch { skipped.push(rel); }
    }

    if (!written) {
      try { fs.rmdirSync(bookDir); } catch { /* 目录非空则留着 */ }
      sendError(res, 400, '没有有效章节（全部为空或超过 300KB/章）');
      return;
    }

    /* 复用扫描入库逻辑：自然排序、卷名清洗、章节 id 一并完成 */
    scanAndImportNovels();
    saveDb();
    const novel = db.novels.find(n => n.dirPath === bookDir) || null;
    sendJson(res, 200, {
      ok: true,
      written,
      skipped,
      title: novel ? novel.title : dirName,
      novelId: novel ? novel.id : null,
    });
    return;
  }

  if ((m = p.match(/^\/api\/novels\/([\w-]+)$/)) && req.method === 'GET') {
    const n = db.novels.find(x => x.id === m[1]);
    if (!n) { sendError(res, 404, '小说不存在'); return; }
    sendJson(res, 200, serializeNovel(n, true));
    return;
  }

  /* 章节正文：带卷名与上一章 / 下一章，方便阅读页连续翻章 */
  if ((m = p.match(/^\/api\/novels\/([\w-]+)\/chapters\/([\w-]+)$/)) && req.method === 'GET') {
    const n = db.novels.find(x => x.id === m[1]);
    if (!n) { sendError(res, 404, '小说不存在'); return; }
    const flat = [];
    for (const v of n.volumes || []) {
      for (const c of v.chapters || []) flat.push({ vol: v.name, c });
    }
    const idx = flat.findIndex(x => x.c.id === m[2]);
    if (idx < 0) { sendError(res, 404, '章节不存在'); return; }
    const cur = flat[idx];
    let content = '';
    try { content = fs.readFileSync(cur.c.filePath, 'utf8'); } catch { /* 文件丢失则显示为空 */ }
    sendJson(res, 200, {
      id: cur.c.id,
      title: cur.c.title,
      volume: cur.vol,
      content,
      words: cur.c.words || 0,
      index: idx,
      total: flat.length,
      prevId: idx > 0 ? flat[idx - 1].c.id : null,
      nextId: idx < flat.length - 1 ? flat[idx + 1].c.id : null,
      novelId: n.id,
      novelTitle: n.title,
    });
    return;
  }

  if ((m = p.match(/^\/api\/novels\/([\w-]+)\/view$/)) && req.method === 'POST') {
    const n = db.novels.find(x => x.id === m[1]);
    if (!n) { sendError(res, 404, '小说不存在'); return; }
    n.views = (n.views || 0) + 1;
    saveDb();
    sendJson(res, 200, { views: n.views });
    return;
  }

  /* 只把小说移出书架，不删除 articles 里的源文件 */
  if ((m = p.match(/^\/api\/novels\/([\w-]+)$/)) && req.method === 'DELETE') {
    const n = db.novels.find(x => x.id === m[1]);
    if (!n) { sendError(res, 404, '小说不存在'); return; }
    const isOwner = (q.get('by') || '').trim().toLowerCase() === String(n.uploader).trim().toLowerCase();
    if (!isAdminReq(req) && !isOwner) {
      sendError(res, 403, '只能由发布者本人或管理员删除');
      return;
    }
    db.novels = db.novels.filter(x => x.id !== n.id);
    saveDb();
    sendJson(res, 200, { ok: true });
    return;
  }

  /* ---------------- 图片 API ---------------- */
  if (p === '/api/images' && req.method === 'GET') {
    const kw = (q.get('q') || '').trim().toLowerCase();
    const sort = q.get('sort') || 'new';
    let list = db.images.slice();
    if (kw) {
      list = list.filter(im =>
        [im.title, im.desc, im.uploader, im.origName].join('\n').toLowerCase().includes(kw));
    }
    if (sort === 'hot') list.sort((a, b) => (b.views || 0) - (a.views || 0));
    else if (sort === 'size') list.sort((a, b) => (b.size || 0) - (a.size || 0));
    else list.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
    sendJson(res, 200, { total: list.length, images: list.slice(0, 1000).map(serializeImage) });
    return;
  }

  if (p === '/api/upload/image' && req.method === 'POST') return handleImageUpload(req, res, q);

  if ((m = p.match(/^\/api\/images\/([\w-]+)\/view$/)) && req.method === 'POST') {
    const im = db.images.find(x => x.id === m[1]);
    if (!im) { sendError(res, 404, '图片不存在'); return; }
    im.views = (im.views || 0) + 1;
    saveDb();
    sendJson(res, 200, { views: im.views });
    return;
  }

  if ((m = p.match(/^\/api\/images\/([\w-]+)$/)) && req.method === 'PATCH') {
    const im = db.images.find(x => x.id === m[1]);
    if (!im) { sendError(res, 404, '图片不存在'); return; }
    let data;
    try { data = await readJsonBody(req); }
    catch { sendError(res, 413, '请求体过大'); return; }
    const isOwner = (q.get('by') || '').trim().toLowerCase() === String(im.uploader).trim().toLowerCase();
    if (!isAdminReq(req) && !isOwner) {
      sendError(res, 403, '需要管理员密钥或上传者本人才能修改');
      return;
    }
    if (typeof data.title === 'string' && data.title.trim()) im.title = data.title.trim().slice(0, 100);
    if (typeof data.desc === 'string') im.desc = data.desc.trim().slice(0, 500);
    saveDb();
    sendJson(res, 200, serializeImage(im));
    return;
  }

  if ((m = p.match(/^\/api\/images\/([\w-]+)$/)) && req.method === 'DELETE') {
    const im = db.images.find(x => x.id === m[1]);
    if (!im) { sendError(res, 404, '图片不存在'); return; }
    const isOwner = (q.get('by') || '').trim().toLowerCase() === String(im.uploader).trim().toLowerCase();
    if (!isAdminReq(req) && !isOwner) {
      sendError(res, 403, '只能由上传者本人或管理员删除');
      return;
    }
    for (const f of [im.filePath, path.join(THUMBS_DIR, im.id + '.jpg')]) {
      try { fs.unlinkSync(f); } catch { /* 文件可能本就不存在 */ }
    }
    db.images = db.images.filter(x => x.id !== im.id);
    saveDb();
    sendJson(res, 200, { ok: true });
    return;
  }

  /* 管理员密钥校验 */
  if (p === '/api/admin/verify' && req.method === 'POST') {
    if (isAdminReq(req)) { sendJson(res, 200, { ok: true }); return; }
    sendError(res, 403, '密钥不正确');
    return;
  }

  if (p === '/api/scan' && req.method === 'POST') {
    const r = scanAndImport();   // 视频 + 文章 + 图片 + 小说 一次性扫描
    sendJson(res, 200, {
      imported: r.videos + r.articles + r.images,
      videos: r.videos, articles: r.articles, images: r.images,
      novels: r.novels, novelChapters: r.novelChapters,
    });
    return;
  }

  if (p === '/api/stats' && req.method === 'GET') {
    const totalSize = db.videos.reduce((s, v) => s + (v.size || 0), 0);
    sendJson(res, 200, {
      name: SITE_NAME,
      count: db.videos.length,
      totalSize,
      articleCount: db.articles.length,
      imageCount: db.images.length,
      novelCount: (db.novels || []).length,
    });
    return;
  }

  // ---------- 静态页面 ----------
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, p);
  sendError(res, 405, '不支持的请求方法');
});

/* 大文件上传/播放需要放宽超时 */
server.requestTimeout = 0;
server.headersTimeout = 60 * 1000;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n[错误] 端口 ${PORT} 已被占用。`);
    console.error('解决办法：先关掉旧的发布站窗口，或用其他端口启动：');
    console.error(`  set PORT=8900 && node server.js\n`);
  } else {
    console.error('[错误]', err);
  }
  process.exit(1);
});

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
server.listen(PORT, '0.0.0.0', () => {
  scanAndImport();

  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) ips.push(ni.address);
    }
  }

  console.log('');
  console.log('  ================================');
  console.log(`   ${SITE_NAME} 已启动`);
  console.log('  ================================');
  console.log(`   本机访问:   http://localhost:${PORT}`);
  for (const ip of ips) {
    console.log(`   局域网访问: http://${ip}:${PORT}`);
  }
  console.log('   停止服务:   在本窗口按 Ctrl+C');
  console.log('   --------------------------------');
  console.log(`   管理员密钥:  ${ADMIN_KEY}`);
  console.log('   （在网站右上角 🔑 图标处输入此密钥，');
  console.log('     即可删除/编辑任何人发布的视频、文章与图片）');
  console.log('   --------------------------------');
  console.log('   提示: 第一次其他设备访问时,');
  console.log('         Windows 防火墙弹窗请点"允许访问"');
  console.log('  ================================');
  console.log('');

  if (process.argv.includes('--open')) {
    const { spawn } = require('child_process');
    spawn('cmd', ['/c', 'start', '', `http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).unref();
  }
});
