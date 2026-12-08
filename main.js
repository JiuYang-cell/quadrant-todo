'use strict';

/*
 * Quadrant TodoList (quadrant-todo)
 * ---------------------------------------------------------------
 * 1. 任务创建时必须选择四象限级别（Q1~Q4）
 * 2. 月视图：每个日期格可新建事项；跨天事项按周切分成甘特横条
 * 3. 点日期进入「当日详情」，把当天所有事项按四象限 2x2 分布
 * 4. 「月度统计」把当月所有事项按四象限汇总
 *
 * 联动：所有写操作走 plugin.persist() -> notifyAll()，
 * 广播重绘所有已打开的视图（月历 / 当日详情 / 多标签页），
 * 因此日详情与月历数据始终一致。
 */

const {
  Plugin, ItemView, Modal, Notice, PluginSettingTab, Setting, requestUrl, TFolder,
} = require('obsidian');

const VIEW_TYPE = 'quadrant-todo-view';
const PLUGIN_NAME = 'Quadrant TodoList';   // 插件正式名称（不随界面语言变化）

const DEFAULT_QUADS = [
  { key: 'q1', id: 1, emoji: '🟥', name: '立即做',       axis: '重要 × 紧急',     color: '#e74c3c' },
  { key: 'q2', id: 2, emoji: '🟩', name: '计划做',       axis: '重要 × 不紧急',   color: '#27ae60' },
  { key: 'q3', id: 3, emoji: '🟨', name: '委托 / 简化',  axis: '不重要 × 紧急',   color: '#f39c12' },
  { key: 'q4', id: 4, emoji: '🟦', name: '减少 / 放弃',  axis: '不重要 × 不紧急', color: '#3498db' },
];

const DEFAULT_SETTINGS = {
  weekStart: 1,          // 1=周一 0=周日
  defaultView: 'month',  // month | day | stats
  defaultQuadrant: 2,
  showCompleted: true,
  maxPerCell: 3,
  statsScope: 'overlap', // overlap=与本月有交集 | startInMonth=仅开始于本月
  showHolidays: true,    // 月历上显示法定节假日与节气
  uiLang: 'auto',        // auto=跟随 Obsidian 系统语言 | zh | en
  dailyFolder: '四象限计划/每日详情',  // 每日详情笔记存放目录（相对库根）
  dataRoot: '四象限计划',                 // 数据根路径（相对库根）
  dataSubPath: '数据',                    // 数据子路径（相对根路径）
  dataFile: '四象限计划/数据/quadrant-todo.json', // 库内数据文件：重装/换设备也能读回
  autoSyncDaily: true,   // 打开/刷新当日详情时自动同步笔记
  autoSyncFromNotes: true, // 笔记里勾选/改名/新增后自动同步回插件
  quads: DEFAULT_QUADS.map(q => Object.assign({}, q)),
};

/* ---------------- 通用工具 ---------------- */

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}
function pad(n) { return String(n).padStart(2, '0'); }
function fmtDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parseDate(s) {
  const p = String(s || '').split('-').map(Number);
  return new Date(p[0] || 1970, (p[1] || 1) - 1, p[2] || 1);
}
function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}
function diffDays(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000);
}
function today() { return fmtDate(new Date()); }
function formatClock(ts) {
  const d = new Date(Number(ts) || 0);
  if (isNaN(d.getTime())) return '';
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
const ENCOURAGE_ZH = [
  '先完成，再完美；今天只要向前一小步。',
  '把大事拆小，把今天过好。',
  '你不需要很厉害才能开始，开始了才会变厉害。',
  '专注眼前这一件小事，进度会自己出现。',
  '慢一点没关系，别停下来。',
  '今天的努力，会在未来的某天回赠你。',
  '先做十分钟，剩下的交给惯性。',
  '与其焦虑一整天，不如先完成一件。',
  '把能做的做好，就是很好的今天。',
  '每一个勾选，都是给自己的小小肯定。',
  '不必和别人比，只要比昨天的自己前进一步。',
  '行动是治愈焦虑的良药。',
  '今天也请温柔而坚定地对待自己。',
  '完成一件小事，就离想要的生活近一点。',
  '给自己一点耐心，成长需要时间。',
];
const ENCOURAGE_EN = [
  'Done is better than perfect. Start with one small step today.',
  'Break it down, and make today count.',
  'You do not have to be great to start; you start to become great.',
  'Focus on the next small thing and let progress follow.',
  'Slow is fine. Just do not stop.',
  'Today’s effort will come back to you one day.',
  'Start with ten minutes; momentum will handle the rest.',
  'One finished task beats a whole day of worry.',
  'Doing what you can is a good day.',
  'Every checked box is a small kindness to yourself.',
  'Progress over perfection.',
  'Action is the antidote to anxiety.',
  'Be gentle and firm with yourself today.',
  'One small win brings you closer to the life you want.',
];
function encouragementFor(date) {
  const list = UI_LANG === 'en' ? ENCOURAGE_EN : ENCOURAGE_ZH;
  let h = 0;
  for (let i = 0; i < date.length; i++) h = (h * 31 + date.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}
function monthStart(y, m) { return y + '-' + pad(m) + '-01'; }
function monthEnd(y, m) { return fmtDate(new Date(y, m, 0)); }
function monthLabel(y, m) {
  if (UI_LANG === 'en') {
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  return y + ' 年 ' + m + ' 月';
}
function weekdayCn(s) {
  const i = parseDate(s).getDay();
  return UI_LANG === 'en'
    ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]
    : ['日', '一', '二', '三', '四', '五', '六'][i];
}
function uid() { return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
// 规范化库内目录：去掉盘符/前导斜杠/上跳，禁止 .md 结尾
function cleanVaultFolder(p) {
  let s = String(p || '').replace(/\\/g, '/').trim();
  s = s.replace(/^[a-zA-Z]:/, '').replace(/^\/+/, '').replace(/\.md$/i, '');
  s = s.split('/').map(x => x.trim()).filter(x => x && x !== '.' && x !== '..').join('/');
  return s.replace(/\/{2,}/g, '/').replace(/\/$/, '');
}
// 子路径统一为相对根路径：即使收到「根/子」也自动去掉根前缀
function relativeToRoot(sub, root) {
  let s = cleanVaultFolder(sub);
  const r = cleanVaultFolder(root);
  if (r && (s === r || s.startsWith(r + '/'))) s = s.slice(r.length).replace(/^\/+/, '');
  return s;
}
// 规范化库内文件路径（保留扩展名）
// Git 双端同时写同一份数据文件会产生 <<<<<<< / ======= / >>>>>>> 冲突标记。
// 解析失败时按「本地(HEAD/ours)一侧」抢救，至少能启动插件而不是丢数据。
function parseVaultJson(raw) {
  try { return { data: JSON.parse(raw), repaired: false }; } catch (e) { /* 继续尝试 */ }
  if (!/^<<<<<<<[^\n]*$/m.test(raw)) return { data: null, repaired: false };
  const cleaned = raw.replace(
    /^<<<<<<<[^\n]*\r?\n([\s\S]*?)^=======\r?\n[\s\S]*?^>>>>>>>[^\n]*\r?$/gm, '$1');
  try { return { data: JSON.parse(cleaned), repaired: true }; } catch (e) { return { data: null, repaired: false }; }
}

function cleanVaultFile(p, ext) {
  let s = String(p || '').replace(/\\/g, '/').trim();
  s = s.replace(/^[a-zA-Z]:/, '').replace(/^\/+/, '');
  s = s.split('/').map(x => x.trim()).filter(x => x && x !== '.' && x !== '..').join('/')
    .replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
  if (ext && !new RegExp('\\.' + ext + '$', 'i').test(s)) s += '.' + ext;
  return s;
}
function debounce(fn, ms) {
  let timer = null;
  return function () { clearTimeout(timer); timer = setTimeout(fn, ms); };
}
function hexToRgba(hex, alpha) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (isNaN(n)) return 'rgba(128,128,128,' + alpha + ')';
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
function normSettings(s) {
  const out = Object.assign({}, DEFAULT_SETTINGS);
  out.quads = DEFAULT_QUADS.map(q => Object.assign({}, q));
  if (!s || typeof s !== 'object') return out;
  if (s.weekStart === 0 || s.weekStart === 1) out.weekStart = s.weekStart;
  if (['month', 'day', 'stats'].indexOf(s.defaultView) >= 0) out.defaultView = s.defaultView;
  const dq = Number(s.defaultQuadrant);
  if (dq >= 1 && dq <= 4) out.defaultQuadrant = dq;
  if (typeof s.showCompleted === 'boolean') out.showCompleted = s.showCompleted;
  const mp = Number(s.maxPerCell);
  if (mp >= 1 && mp <= 10) out.maxPerCell = mp;
  if (['overlap', 'startInMonth'].indexOf(s.statsScope) >= 0) out.statsScope = s.statsScope;
  if (typeof s.showHolidays === 'boolean') out.showHolidays = s.showHolidays;
  if (['auto', 'zh', 'en'].indexOf(s.uiLang) >= 0) out.uiLang = s.uiLang;
  if (typeof s.dailyFolder === 'string' && s.dailyFolder.trim()) out.dailyFolder = cleanVaultFolder(s.dailyFolder);
  if (typeof s.dataFile === 'string') out.dataFile = cleanVaultFile(s.dataFile, 'json');
  if (typeof s.dataRoot === 'string') out.dataRoot = cleanVaultFolder(s.dataRoot);
  if (typeof s.dataSubPath === 'string') out.dataSubPath = cleanVaultFolder(s.dataSubPath);
  // 兼容旧版本：只有 dataFile 时，按「根目录 / 子目录 / 文件名」拆分
  if (s.dataRoot === undefined && typeof s.dataFile === 'string') {
    const parts = cleanVaultFile(s.dataFile, 'json').split('/');
    if (parts.length > 1) out.dataRoot = parts[0];
    if (parts.length > 2) out.dataSubPath = parts.slice(1, -1).join('/');
  }
  out.dataSubPath = relativeToRoot(out.dataSubPath, out.dataRoot);
  if (typeof s.autoSyncDaily === 'boolean') out.autoSyncDaily = s.autoSyncDaily;
  if (typeof s.autoSyncFromNotes === 'boolean') out.autoSyncFromNotes = s.autoSyncFromNotes;
  if (Array.isArray(s.quads) && s.quads.length === 4) {
    s.quads.forEach((q, i) => {
      if (q && typeof q.name === 'string') out.quads[i].name = q.name;
      if (q && /^#[0-9a-fA-F]{6}$/.test(q.color)) out.quads[i].color = q.color;
    });
  }
  return out;
}
function normTask(t) {
  if (!t || !t.title) return null;
  // start 为空 = 未安排事项（停在日历下方的收件箱里，拖到日期上才排期）
  let start = String(t.start || '');
  let end = String(t.end || '');
  if (!start) {
    start = ''; end = '';
  } else {
    if (!end) end = start;
    if (end < start) { const tmp = start; start = end; end = tmp; }
  }
  const q = Number(t.quadrant);
  return {
    id: t.id || uid(),
    title: String(t.title),
    quadrant: (q >= 1 && q <= 4) ? q : 0,
    start, end,
    done: !!t.done,
    doneAt: Number(t.doneAt) || 0,
    note: t.note ? String(t.note) : '',
    repeat: ['daily', 'weekly', 'monthly', 'yearly'].indexOf(t.repeat) >= 0 ? t.repeat : '',
    seriesId: t.seriesId ? String(t.seriesId) : '',
    createdAt: Number(t.createdAt) || Date.now(),
  };
}
function repeatDates(start, until, freq, max) {
  const out = [];
  if (!start || !until || until < start) return out;
  const base = parseDate(start);
  const y = base.getFullYear(), m = base.getMonth(), d = base.getDate();
  const limit = Number(max) || 366;
  for (let i = 0; out.length < limit; i++) {
    let cur;
    if (freq === 'weekly') {
      cur = new Date(y, m, d + i * 7);
    } else if (freq === 'monthly') {
      const dim = new Date(y, m + i + 1, 0).getDate();
      cur = new Date(y, m + i, Math.min(d, dim));
    } else if (freq === 'yearly') {
      const targetY = y + i;
      const dim = new Date(targetY, m + 1, 0).getDate();
      cur = new Date(targetY, m, Math.min(d, dim));
    } else {
      cur = new Date(y, m, d + i);
    }
    const iso = fmtDate(cur);
    if (iso > until) break;
    out.push(iso);
  }
  return out;
}

function buildWeeks(year, month, weekStart) {
  const first = new Date(year, month - 1, 1);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const gridStart = new Date(year, month - 1, 1 - lead);
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + w * 7 + d);
      days.push(fmtDate(dt));
    }
    weeks.push(days);
  }
  // 去掉完全不属于本月的最后一周（保持视图紧凑）
  const ym = year + '-' + pad(month);
  if (weeks.length > 4 && weeks[weeks.length - 1].every(d => !d.startsWith(ym))) weeks.pop();
  return weeks;
}

/* ============================================================
   界面语言：跟随 Obsidian 系统语言（也可在设置里手动指定）
   ============================================================ */

const EN = {
  // 通用
  '新建四象限任务': 'New quadrant task',
  '月视图': 'Month',
  '当日详情': 'Day',
  '月度统计': 'Monthly',
  '年度统计': 'Yearly',
  '今天': 'Today',
  '+ 新建事项': '+ New task',
  '新建事项': 'New task',
  '编辑事项': 'Edit task',
  '事项标题': 'Title',
  '要做什么？': 'What to do?',
  '四象限级别（必选）': 'Quadrant (required)',
  '备注': 'Notes',
  '备注（可选）': 'Notes (optional)',
  '删除': 'Delete',
  '取消': 'Cancel',
  '保存': 'Save',
  '编辑': 'Edit',
  '合计': 'Total',
  '无': 'None',
  '未安排': 'Unscheduled',
  '已完成': 'Done',
  '完成率': 'Completion',
  '事项总数': 'Total tasks',
  '跨天事项': 'Multi-day',
  '复盘天数': 'Days reviewed',
  '共 ': 'Total ',
  ' 项': '',
  '完成 ': 'Done ',
  '完成率 ': 'Rate ',
  '占本月 ': 'of month ',
  '占全年 ': 'of year ',
  '待办': 'To do',
  '打开今日详情笔记': 'Open today’s detail note',
  '每日详情笔记': 'Daily note',
  '📄 每日详情笔记': '📄 Daily note',
  '每天一个 Markdown 笔记，按四象限列出当天事项并附当日复盘。可写相对库根目录的路径；只更新笔记中由插件托管的区块，你手写的内容不会被覆盖。':
    'One Markdown note per day, listing tasks by quadrant plus the daily review. Path is relative to the vault root; only the plugin-managed block is updated, your own text is preserved.',
  '存放文件夹': 'Note folder',
  '相对 Obsidian 库根目录，支持多级目录；留空则放在库根目录':
    'Relative to the vault root; subfolders supported. Empty = vault root',
  '四象限计划/每日详情': 'Quadrant TodoList/Daily',
  '自动同步到笔记': 'Auto-sync to note',
  '打开或刷新当日详情时自动写入 / 更新该日笔记；关闭后只能通过「📄 每日详情笔记」按钮手动生成':
    'Write/update the note whenever a day view opens or refreshes. When off, use the 📄 Daily note button instead.',
  '批量补建已有日期': 'Generate notes for existing dates',
  '为所有已有事项和复盘记录的日期各生成一个笔记文件':
    'Create one note for every date that has tasks or a review',
  '立即生成': 'Generate now',
  '本地数据': 'Local data',
  '任务、复盘与设置保存在 Vault 内的 JSON 文件里，不在插件目录中。把插件发布/重装到别的库后，只要把这个文件放进库里，打开插件就会自动读回数据。':
    'Tasks, reviews and settings live in a JSON file inside the vault, not in the plugin folder. After publishing/reinstalling into another vault, just place this file there and the plugin will load it on startup.',
  '数据文件': 'Data file',
  '相对库根目录的 .json 路径；修改后会自动把当前数据写入新位置':
    'Path to a .json file relative to the vault root; current data is written to the new location on change',
  '四象限计划/数据/quadrant-todo.json': 'Quadrant TodoList/data/quadrant-todo.json',
  '重新载入 / 立即导出': 'Reload / export',
  '文件存在时以文件为准重新读取；不存在时把当前数据写进去':
    'Read from the file when it exists; otherwise write current data to it',
  '重新载入': 'Reload',
  '导出到文件': 'Export to file',
  '从每日详情笔记导入': 'Import from daily notes',
  '扫描存放文件夹里的 YYYY-MM-DD.md，把托管区块中的任务反向导入（按日期+标题去重）':
    'Scan YYYY-MM-DD.md in the note folder and import tasks from the managed block (deduped by date + title)',
  '扫描并导入': 'Scan & import',
  '默认视图': 'Default view',
  // 月历
  '点日期数字看当日四象限详情 · 点格子右上角 + 新建 · 跨天事项自动变成横条 · 任一处修改，月历与详情实时联动':
    'Click a date number for day detail · click + in a cell to add · multi-day items become bars · everything stays in sync',
  '打开当日详情（': 'Open day detail (',
  '在这天新建事项': 'New task on this day',
  '标记完成': 'Toggle done',
  '在这个日期新建事项': 'New task on this date',
  '+ 还有 ': '+ ',
  '点击编辑': 'Click to edit',
  '左右拖动改日期 · 拖两端改时长 · 点击编辑':
    'Drag to move · drag edges to resize · click to edit',
  '拖动可改期 · 点击编辑': 'Drag to reschedule · click to edit',
  '未安排（': 'Unscheduled (',
  '拖到上方日历任意日期即可排期；日历里的事项拖回这里可取消排期':
    'Drag onto any date to schedule; drag back here to clear the date',
  '新建未安排事项': 'New unscheduled task',
  '暂无未安排事项 · 点右上角 + 添加，或把日历里的事项拖到这里':
    'Nothing unscheduled · click + or drag items back here',
  '暂无未安排事项 · 在下方输入框回车添加，或把日历里的事项拖到这里':
    'Nothing unscheduled · type below and press Enter, or drag items back here',
  '添加': 'Add',
  '详细': 'Details',
  '打开完整编辑（备注、跨天…）': 'Open full editor (notes, multi-day…)',
  '四象限级别': 'Quadrant level',
  '可选：直接排到某天（留空＝未安排）': 'Optional: schedule a date (empty = inbox)',
  '取消排期 → 未安排': 'Clear date',
  '排到 ': 'Schedule on ',
  '拖到日历日期或下方收件箱': 'Drop on a date or the inbox below',
  '单日': 'Single day',
  '单日事项 · 显示在该日期格内': 'Single-day task · shown in that cell',
  '未评分': 'Not rated',
  '今日完成度': 'Today’s completion',
  '已保存': 'Saved',
  '输入中…': 'Typing…',
  // 当日详情
  '· 已完成 ': ' · done ',
  '← 返回月视图': '← Back to month',
  '← 紧急　': '← Urgent　',
  '　不紧急 →': '　Not urgent →',
  '↑ 重要　　↓ 不重要': '↑ Important　　↓ Not important',
  '暂无事项，点右上角 + 添加': 'No tasks yet — click + to add',
  '📝 今日复盘': '📝 Daily review',
  '自动保存 · 仅属于 ': 'Auto-saved · ',
  '✅ 做得好': '✅ What went well',
  '🔧 待改进': '🔧 What to improve',
  '🎯 明日重点': '🎯 Tomorrow’s focus',
  '今天哪些事推进得不错？': 'What moved forward today?',
  '哪里卡住了、下次怎么避免？': 'Where did you get stuck? How to avoid it?',
  '明天最重要的 1~3 件事': 'Top 1–3 things for tomorrow',
  // 统计
  '按四象限汇总': 'Summary by quadrant',
  '按四象限汇总（全年）': 'Summary by quadrant (year)',
  '汇总明细': 'Summary detail',
  '象限': 'Quadrant',
  '总数': 'Total',
  '未完成': 'Open',
  '占比': 'Share',
  '当月全部事项（按象限分组）': 'All tasks this month (by quadrant)',
  '全年事项（按象限分组）': 'All tasks this year (by quadrant)',
  '12 个月趋势（点柱子查看该月统计）': '12-month trend (click a bar)',
  '月度 × 象限分布': 'Month × quadrant',
  '月份': 'Month',
  '复盘': 'Review',
  '统计口径：与本月有交集（含跨月事项）': 'Scope: overlapping the month (incl. cross-month)',
  '统计口径：仅开始日期落在本月': 'Scope: starting in the month only',
  ' 年 · 全年统计（含跨月事项；月度趋势按开始日期计入月份）':
    ' · yearly stats (cross-month included; trend by start date)',
  // 设置
  '设置与任务一起保存在本插件的 data.json 中，会随 Obsidian 库同步。修改后所有已打开的月历 / 当日详情 / 月度统计视图会立即联动刷新。':
    'Settings are stored in this plugin’s data.json together with your tasks and sync with the vault. Changes refresh every open view immediately.',
  '常规': 'General',
  '界面语言': 'Interface language',
  '默认跟随 Obsidian 的系统语言；也可手动锁定为中文或英文':
    'Follows Obsidian’s language by default; you can pin Chinese or English.',
  '自动（跟随 Obsidian）': 'Auto (follow Obsidian)',
  '中文': '中文',
  'English': 'English',
  '每周起始日': 'First day of week',
  '月视图第一列是周一还是周日': 'Whether the month grid starts on Monday or Sunday',
  '周一': 'Monday',
  '周日': 'Sunday',
  '打开插件时的默认视图': 'Default view when opened',
  '新建事项的默认象限': 'Default quadrant for new tasks',
  '显示': 'Display',
  '显示已完成的事项': 'Show completed tasks',
  '关闭后，月历与当日详情中隐藏已勾选项（月度统计始终按全部事项计算）':
    'When off, checked items are hidden in the month and day views (stats always count everything).',
  '月历每格最多显示': 'Max items per day cell',
  '超出的单日事项折叠为「+ 还有 N 项」，点击可进入当日详情':
    'Overflow collapses into “+ N more”; click it to open the day view.',
  '在月历上显示节假日与节气': 'Show holidays & solar terms on the calendar',
  '显示中国法定节假日（含调休上班）与二十四节气':
    'Show Chinese statutory holidays (incl. makeup workdays) and the 24 solar terms.',
  '统计': 'Statistics',
  '月度统计口径': 'Monthly stats scope',
  '「与本月有交集」会把跨月事项也算进本月；「仅开始于本月」只统计开始日期落在本月的事项':
    '“Overlapping” counts cross-month tasks into this month; “Starting in” only counts tasks that start here.',
  '与本月有交集（含跨月）': 'Overlapping the month (incl. cross-month)',
  '仅开始于本月': 'Starting in the month only',
  '四象限名称与配色': 'Quadrant names & colors',
  '默认与日记模板一致（红 / 绿 / 黄 / 蓝）。改名或改色后，月历横条、当日卡片、月度统计里的标签同步变化。':
    'Defaults match the diary template (red / green / yellow / blue). Renaming or recoloring updates bars, cards and stats.',
  '的显示名称与颜色': ' display name and color',
  '名称': 'Name',
  '选择颜色': 'Pick a color',
  '数据': 'Data',
  '导出任务数据': 'Export tasks',
  '把当前全部任务以 JSON 写入库内备份文件，便于备份':
    'Write all tasks as JSON to a backup file inside your vault.',
  '导出备份': 'Export backup',
  '导出失败：': 'Export failed: ',
  '已导出任务备份：': 'Tasks backup exported: ',
  '清空所有事项': 'Clear all tasks',
  '不可撤销。建议先用上方「导出备份」备份。':
    'Irreversible. Export a backup first.',
  '清空全部': 'Clear all',
  '确定清空全部 ': 'Clear all ',
  ' 条事项？此操作不可撤销。': ' tasks? This cannot be undone.',
  '已清空所有事项': 'All tasks cleared',
  '确定删除事项「': 'Delete “',
  '」？': '”?',
  '请填写事项标题': 'Please enter a title',
  '事项已删除': 'Task deleted',
  // 节假日
  '元旦': 'New Year',
  '春节': 'Spring Festival',
  '清明节': 'Qingming',
  '劳动节': 'Labour Day',
  '端午节': 'Dragon Boat',
  '中秋节': 'Mid-Autumn',
  '国庆节': 'National Day',
  '清明节、劳动节': 'Qingming / Labour',
  '休': 'Off',
  '调休上班': 'Work',
};

let UI_LANG = 'zh';

function obsidianLang() {
  // Read Obsidian's own UI language marker only; nothing is written to
  // Plugin data always goes through Obsidian's saveData() API.
  let l = '';
  try { l = document.documentElement.lang || ''; } catch (e) { /* noop */ }
  if (!l) { try { l = (window.i18next && window.i18next.language) || ''; } catch (e) { /* noop */ } }
  if (!l) { try { l = navigator.language || ''; } catch (e) { /* noop */ } }
  return String(l || 'zh').toLowerCase();
}
function resolveLang(pref) {
  if (pref === 'zh' || pref === 'en') return pref;
  return obsidianLang().indexOf('zh') === 0 ? 'zh' : 'en';
}
Object.assign(EN, {
  '设置与任务一起保存在本插件的 data.json 中，会随 Obsidian 库同步。修改后所有已打开的月历 / 当日详情 / 月度统计视图会立即联动刷新。':
    'Settings are stored with tasks in the plugin’s data.json and sync with your vault. Changes refresh every open calendar, day, and stats view immediately.',
  '界面语言': 'Interface language',
  '默认跟随 Obsidian 的系统语言；也可手动锁定为中文或英文':
    'Follows Obsidian’s language by default; you can also lock it to Chinese or English.',
  '自动（跟随 Obsidian）': 'Auto (follow Obsidian)',
  '中文': 'Chinese',
  '每周起始日': 'Week starts on',
  '月视图第一列是周一还是周日': 'Whether the first column is Monday or Sunday.',
  '周一': 'Monday',
  '周日': 'Sunday',
  '打开插件时的默认视图': 'Default view when opening',
  '新建事项的默认象限': 'Default quadrant for new tasks',
  '常规': 'General',
  '显示': 'Display',
  '显示已完成的事项': 'Show completed tasks',
  '关闭后，月历与当日详情中隐藏已勾选项（月度统计始终按全部事项计算）':
    'Hide completed tasks in the calendar and day view (stats always count all tasks).',
  '在月历上显示节假日与节气': 'Show holidays and solar terms',
  '显示中国法定节假日（含调休上班）与二十四节气':
    'Show Chinese public holidays (including make-up workdays) and the 24 solar terms.',
  '月历每格最多显示': 'Max tasks per day cell',
  '超出的单日事项折叠为「+ 还有 N 项」，点击可进入当日详情':
    'Extra tasks collapse into “+ N more”; click to open the day view.',
  '每日详情笔记': 'Daily notes',
  '每天一个 Markdown 笔记，按四象限列出当天事项并附当日复盘。可写相对库根目录的路径；只更新笔记中由插件托管的区块，你手写的内容不会被覆盖。':
    'One Markdown note per day, listing tasks by quadrant with a daily review. The path is relative to the vault root; only the managed block is updated, so your own text is preserved.',
  '存放文件夹': 'Folder',
  '相对 Obsidian 库根目录，支持多级目录；留空则放在库根目录':
    'Relative to the vault root; multi-level folders are supported. Leave empty for the vault root.',
  '自动同步到笔记': 'Auto-sync to notes',
  '打开或刷新当日详情时自动写入 / 更新该日笔记；关闭后只能通过「📄 每日详情笔记」按钮手动生成':
    'Write or update the daily note when opening or refreshing the day view. When off, use the 📄 Daily note button to generate it manually.',
  '笔记修改同步回日历': 'Sync note edits back to calendar',
  '在每日笔记里勾选、改名或新增任务后，自动更新插件数据和日历':
    'Update the plugin data and calendar when you check, rename, or add tasks in the daily note.',
  '批量补建已有日期': 'Create notes for existing dates',
  '为所有已有事项和复盘记录的日期各生成一个笔记文件':
    'Generate a note for every date that has tasks or a review.',
  '立即生成': 'Generate now',
  '本地数据': 'Local data',
  '任务、复盘与设置保存在 Vault 内的 JSON 文件里，不在插件目录中。把插件发布/重装到别的库后，只要把这个文件放进库里，打开插件就会自动读回数据。':
    'Tasks, reviews, and settings live in a JSON file inside the vault, not the plugin folder. After reinstalling the plugin in another vault, put this file in that vault and the plugin will read it back.',
  '数据根路径': 'Data root path',
  'Vault 内的数据根目录，默认「四象限计划」；输入时会提示已有文件夹':
    'Vault folder used as the data root. Existing folders are suggested as you type.',
  '数据子路径': 'Data subpath',
  '相对根路径的子目录（例如「数据」，不是绝对路径）；最终文件为 <根>/<子>/quadrant-todo.json':
    'Subfolder relative to the root (not an absolute path). The final file is <root>/<sub>/quadrant-todo.json.',
  '当前数据文件：': 'Current data file: ',
  '重新载入 / 立即导出': 'Reload / export now',
  '文件存在时以文件为准重新读取；不存在时把当前数据写进去':
    'If the file exists, reload from it; otherwise write the current data to it.',
  '重新载入': 'Reload',
  '导出到文件': 'Export to file',
  '从每日详情笔记导入': 'Import from daily notes',
  '扫描存放文件夹里的 YYYY-MM-DD.md，把托管区块中的任务反向导入（按日期+标题去重）':
    'Scan YYYY-MM-DD.md files in the daily folder and import tasks from managed blocks (deduplicated by date and title).',
  '扫描并导入': 'Scan and import',
  '统计': 'Statistics',
  '月度统计口径': 'Monthly stats scope',
  '「与本月有交集」会把跨月事项也算进本月；「仅开始于本月」只统计开始日期落在本月的事项':
    '“Overlaps this month” includes multi-month tasks; “Starts this month” counts only tasks starting this month.',
  '与本月有交集（含跨月）': 'Overlaps this month (including multi-month)',
  '仅开始于本月': 'Starts this month',
  '四象限名称与配色': 'Quadrant names and colors',
  '默认与日记模板一致（红 / 绿 / 黄 / 蓝）。改名或改色后，月历横条、当日卡片、月度统计里的标签同步变化。':
    'Defaults match the journal template (red / green / yellow / blue). Renaming or recoloring updates bars, day cards, and stats labels.',
  '名称': 'Name',
  '选择颜色': 'Choose color',
  '导出任务数据': 'Export task data',
  '把当前全部任务以 JSON 写入库内备份文件，便于备份':
    'Write all current tasks to a JSON backup file in the vault.',
  '导出备份': 'Export backup',
  '清空所有事项': 'Clear all tasks',
  '不可撤销。建议先用上方「导出备份」备份。': 'This cannot be undone. Export a backup first.',
  '清空全部': 'Clear all',
  '确定清空全部 ': 'Clear all ',
  ' 条事项？此操作不可撤销。': ' tasks? This cannot be undone.',
  '已清空所有事项': 'All tasks cleared',
});

const EN_KEYS = Object.keys(EN).sort((a, b) => b.length - a.length);

// 翻译任意文案：整串命中优先，其次按最长词条做词内替换
function t(s) {
  if (UI_LANG !== 'en') return s;
  const str = String(s);
  if (EN[str] !== undefined) return EN[str];
  let out = str;
  for (let i = 0; i < EN_KEYS.length; i++) {
    const k = EN_KEYS[i];
    if (out.indexOf(k) >= 0) out = out.split(k).join(EN[k]);
  }
  return out;
}
const tr = (zh, en) => (UI_LANG === 'en' ? en : zh);
const QUAD_EN = {
  '立即做': 'Do now',
  '计划做': 'Schedule',
  '委托 / 简化': 'Delegate / simplify',
  '减少 / 放弃': 'Eliminate',
};
const AXIS_EN = {
  '重要 × 紧急': 'Important × Urgent',
  '重要 × 不紧急': 'Important × Not urgent',
  '不重要 × 紧急': 'Not important × Urgent',
  '不重要 × 不紧急': 'Not important × Not urgent',
};
const qname = (q) => (UI_LANG === 'en' ? (QUAD_EN[q.name] || q.name) : q.name);
const qaxis = (q) => (UI_LANG === 'en' ? (AXIS_EN[q.axis] || q.axis) : q.axis);
const MARK_EN = {
  '小寒': 'Minor Cold', '大寒': 'Major Cold', '立春': 'Start of Spring', '雨水': 'Rain Water',
  '惊蛰': 'Awakening of Insects', '春分': 'Spring Equinox', '清明': 'Pure Brightness', '谷雨': 'Grain Rain',
  '立夏': 'Start of Summer', '小满': 'Grain Buds', '芒种': 'Grain in Ear', '夏至': 'Summer Solstice',
  '小暑': 'Minor Heat', '大暑': 'Major Heat', '立秋': 'Start of Autumn', '处暑': 'End of Heat',
  '白露': 'White Dew', '秋分': 'Autumn Equinox', '寒露': 'Cold Dew', '霜降': 'Frost Descent',
  '立冬': 'Start of Winter', '小雪': 'Minor Snow', '大雪': 'Major Snow', '冬至': 'Winter Solstice',
  '元旦': 'New Year', '情人节': 'Valentine’s Day', '妇女节': 'Women’s Day', '植树节': 'Arbor Day',
  '愚人节': 'April Fools’ Day', '劳动节': 'Labour Day', '青年节': 'Youth Day', '儿童节': 'Children’s Day',
  '建党节': 'Party Day', '建军节': 'Army Day', '教师节': 'Teachers’ Day', '国庆节': 'National Day',
  '平安夜': 'Christmas Eve', '圣诞节': 'Christmas',
  '春节': 'Spring Festival', '清明节': 'Qingming', '端午节': 'Dragon Boat', '中秋节': 'Mid-Autumn',
  '国庆节、中秋节': 'National Day / Mid-Autumn',
  '休': 'Off', '调休上班': 'Work',
};
const markText = (s) => (UI_LANG === 'en' ? (MARK_EN[s] || t(s)) : s);

// 用户内容（任务标题、备注、象限名…）不参与自动翻译
const LOCALIZE_SKIP = [
  'qt-chip-txt', 'qt-bar-txt', 'qt-task-title', 'qt-task-note', 'qt-gi-title',
  'qt-group-head', 'qt-pick-txt', 'qt-quad-title', 'qt-banner-date', 'qt-daynum',
  'qt-title', 'qt-drag-tip', 'qt-input', 'qt-review-input', 'qt-quickadd-quad', 'qt-no-i18n',
];

function localize(root) {
  if (!root || UI_LANG !== 'en') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(n => {
    const s = n.nodeValue;
    if (!s || !/[\u4e00-\u9fa5]/.test(s)) return;
    let p = n.parentNode;
    while (p && p !== root) {
      if (p.classList) {
        for (let i = 0; i < LOCALIZE_SKIP.length; i++) {
          if (p.classList.contains(LOCALIZE_SKIP[i])) return;
        }
      }
      p = p.parentNode;
    }
    const out = t(s);
    if (out !== s) n.nodeValue = out;
  });
}

/* ============================================================
   节假日 / 二十四节气
   ------------------------------------------------------------
   · 节气用太阳视黄经实时推算（不依赖任何在线接口，任意年份可用）
   · 法定节假日按国务院办公厅通知内置（2025–2027），含调休上班日
   ============================================================ */

const SOLAR_TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
];
// 节气对应的太阳黄经（小寒=285°，每节气 +15°）
const TERM_LON = 285;

const FEST_FIXED = {
  '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '03-12': '植树节',
  '04-01': '愚人节', '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节',
  '07-01': '建党节', '08-01': '建军节', '09-10': '教师节', '10-01': '国庆节',
  '12-24': '平安夜', '12-25': '圣诞节',
};

// 国务院办公厅《关于×年部分节假日安排的通知》
const HOLIDAYS = {
  2025: [
    { name: '元旦', from: '2025-01-01', to: '2025-01-01' },
    { name: '春节', from: '2025-01-28', to: '2025-02-04' },
    { name: '清明节', from: '2025-04-04', to: '2025-04-06' },
    { name: '劳动节', from: '2025-05-01', to: '2025-05-05' },
    { name: '端午节', from: '2025-05-31', to: '2025-06-02' },
    { name: '国庆节、中秋节', from: '2025-10-01', to: '2025-10-08' },
  ],
  2026: [
    { name: '元旦', from: '2026-01-01', to: '2026-01-03' },
    { name: '春节', from: '2026-02-15', to: '2026-02-23' },
    { name: '清明节', from: '2026-04-04', to: '2026-04-06' },
    { name: '劳动节', from: '2026-05-01', to: '2026-05-05' },
    { name: '端午节', from: '2026-06-19', to: '2026-06-21' },
    { name: '中秋节', from: '2026-09-25', to: '2026-09-27' },
    { name: '国庆节', from: '2026-10-01', to: '2026-10-07' },
  ],
  2027: [
    { name: '元旦', from: '2027-01-01', to: '2027-01-03' },
    { name: '春节', from: '2027-02-05', to: '2027-02-13' },
    { name: '清明节', from: '2027-04-03', to: '2027-04-05' },
    { name: '劳动节', from: '2027-05-01', to: '2027-05-05' },
    { name: '端午节', from: '2027-06-09', to: '2027-06-09' },
    { name: '中秋节', from: '2027-09-15', to: '2027-09-15' },
    { name: '国庆节', from: '2027-10-01', to: '2027-10-07' },
  ],
};

// 调休上班日
const WORKDAYS = {
  2025: ['2025-01-26', '2025-02-08', '2025-04-27', '2025-09-28', '2025-10-11'],
  2026: ['2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10'],
  2027: ['2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09'],
};

function rad(d) { return d * Math.PI / 180; }

// 太阳视黄经（Meeus 低精度公式，误差约 0.01°）
function sunLongitude(jd) {
  const T = (jd - 2451545.0) / 36525;
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
  const Mr = rad(M);
  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(Mr)
    + (0.019993 - 0.000101 * T) * Math.sin(2 * Mr)
    + 0.000289 * Math.sin(3 * Mr);
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(omega));
  return ((lambda % 360) + 360) % 360;
}

// 某年第 m 月第 idx 个节气（0=前一个，1=后一个）在北京时间的日期
function solarTermDate(y, m, idx) {
  const target = ((TERM_LON + (m - 1) * 30 + idx * 15) % 360 + 360) % 360;
  const guess = Date.UTC(y, m - 1, idx ? 21 : 6) / 86400000 + 2440587.5;
  let jd = guess;
  for (let i = 0; i < 8; i++) {
    const lon = sunLongitude(jd);
    let diff = ((lon - target + 540) % 360) - 180;
    if (Math.abs(diff) < 1e-6) break;
    jd -= diff * 365.2422 / 360;
  }
  const ms = (jd - 2440587.5) * 86400000 + 8 * 3600000; // 转北京时间
  const d = new Date(ms);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const _marksCache = {};

// 某年所有标记：{ 'YYYY-MM-DD': [{ text, kind }] }，kind = off | work | term | fest
function yearMarks(y) {
  if (_marksCache[y]) return _marksCache[y];
  const map = {};
  const add = (date, text, kind) => {
    if (!date) return;
    const arr = map[date] || (map[date] = []);
    // 同一天同名只保留优先级更高的一条（避免「元旦」既算节日又算放假）
    if (!arr.some(x => x.text === text)) arr.push({ text, kind });
  };
  // 法定节假日：首日给节日名，其余标「休」
  (HOLIDAYS[y] || []).forEach(h => {
    let d = h.from;
    let first = true;
    let guard = 0;
    while (d <= h.to && guard++ < 60) {
      add(d, first ? h.name : '休', first ? 'off' : 'off-soft');
      first = false;
      d = addDays(d, 1);
    }
  });
  (WORKDAYS[y] || []).forEach(d => add(d, '调休上班', 'work'));
  // 节气
  for (let m = 1; m <= 12; m++) {
    for (let i = 0; i < 2; i++) {
      const d = solarTermDate(y, m, i);
      if (!d || isNaN(d.getTime())) continue;
      add(fmtDate(d), SOLAR_TERMS[(m - 1) * 2 + i], 'term');
    }
  }
  // 公历固定节日
  Object.keys(FEST_FIXED).forEach(md => add(y + '-' + md, FEST_FIXED[md], 'fest'));
  // 排序：节假日 > 调休 > 节气 > 节日
  const order = { off: 0, 'off-soft': 1, work: 2, term: 3, fest: 4 };
  Object.keys(map).forEach(k => map[k].sort((a, b) => order[a.kind] - order[b.kind]));
  _marksCache[y] = map;
  return map;
}

function dayMarks(date) {
  if (!date) return [];
  const m = yearMarks(Number(String(date).slice(0, 4)));
  return m[date] || [];
}
// 日期格/详情页顶部展示的一行文字
function marksText(date) {
  return dayMarks(date).map(x => markText(x.text)).join(' · ');
}

/* ---------------- 插件主体 ---------------- */

module.exports = class QuadrantTodoPlugin extends Plugin {
  async onload() {
    const saved = await this.loadData();
    this.data = Object.assign({ tasks: [], settings: null, reviews: {}, quotes: {} }, saved || {});
    this.data.tasks = Array.isArray(this.data.tasks)
      ? this.data.tasks.map(normTask).filter(Boolean) : [];
    this.data.settings = normSettings(this.data.settings);
    if (!this.data.quotes || typeof this.data.quotes !== 'object' || Array.isArray(this.data.quotes)) {
      this.data.quotes = {};
    }
    if (!this.data.reviews || typeof this.data.reviews !== 'object' || Array.isArray(this.data.reviews)) {
      this.data.reviews = {};
    }
    UI_LANG = resolveLang(this.data.settings.uiLang);
    // 库内数据文件优先：插件重装 / 换设备后仍可自动读回原有事项
    // 启动早期 Vault 索引尚未建好，直接读写会把已有文件误判为“不存在”，
    // 进而触发 “File already exists”。因此等 layout ready 后再读库内数据。
    if (this.app.workspace.layoutReady) {
      await this.loadVaultData();
      UI_LANG = resolveLang(this.data.settings.uiLang);
    } else {
      this.app.workspace.onLayoutReady(() => {
        this.loadVaultData()
          .then(() => { UI_LANG = resolveLang(this.data.settings.uiLang); this.notifyAll(); })
          .catch(() => {});
      });
    }

    this.registerView(VIEW_TYPE, leaf => new QuadrantTodoView(leaf, this));

    // 每日笔记是双向的：笔记里勾选/改名/新增后，自动同步回插件数据
    this._dailyWriteGuard = {};
    this._noteSyncTimers = {};
    this.registerEvent(this.app.vault.on('modify', (file) => this.onDailyFileModified(file)));
    // 监听库内数据文件：被外部（iPhone 端 App / 其它设备）改写时自动载入，避免手动重启
    this._lastWrittenPayload = this._lastWrittenPayload || '';
    this.registerEvent(this.app.vault.on('modify', (file) => this.onVaultDataFileModified(file)));
    this.addSettingTab(new QTSettingTab(this.app, this));

    this.addRibbonIcon('calendar-days', PLUGIN_NAME, () => this.activateView());
    this.addCommand({
      id: 'open-quadrant-todo', name: (UI_LANG === 'en' ? 'Open ' : '打开 ') + PLUGIN_NAME,
      hotkeys: [{ modifiers: ['Mod'], key: 'T' }],
      callback: () => this.activateView(),
    });
    this.addCommand({
      id: 'open-quadrant-todo-daily-note', name: t('打开今日详情笔记'),
      callback: () => this.openDailyNote(today()),
    });
    this.addCommand({
      id: 'new-quadrant-todo-task', name: t('新建四象限任务'),
      callback: async () => {
        await this.activateView();
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
        if (leaf && leaf.view) leaf.view.openTaskModal(null, { start: today(), end: today() });
      },
    });
  }

  onunload() { /* 视图由 Obsidian 自行清理 */ }

  async persist() {
    await this.saveData(this.data);
    await this.writeVaultData();
    this.notifyAll();
  }

  // 只落盘、不重绘：用于复盘等输入场景，避免输入框失焦
  async saveQuiet() {
    await this.saveData(this.data);
    await this.writeVaultData();
  }

  /* ---------------- 库内本地数据文件 ----------------
   * 数据与笔记都放在 Vault 里（不是插件目录里的 data.json），
   * 这样把插件上传到社区插件库、在别的设备/库重新安装后，
   * 只要库里有这个文件，onload 就能自动读回全部事项、复盘与设置。
   * ------------------------------------------------ */
  dataPath() {
    const s = this.data.settings || {};
    const root = cleanVaultFolder(s.dataRoot);
    const sub = cleanVaultFolder(s.dataSubPath);
    if (root) return cleanVaultFile(root + (sub ? '/' + sub : '') + '/quadrant-todo.json', 'json');
    return cleanVaultFile(s.dataFile, 'json');
  }

  // 串行写队列：并发 persist 时，旧快照不会后写覆盖新数据
  writeVaultData() {
    this._writeChain = (this._writeChain || Promise.resolve())
      .then(() => this._writeVaultDataNow())
      .catch(() => {});
    return this._writeChain;
  }

  async _writeVaultDataNow() {
    // payload 在「真正写入时」才取，保证写进去的永远是最新数据
    const path = this.dataPath();
    const payload = JSON.stringify({
      version: 1, updatedAt: Date.now(),
      tasks: this.data.tasks, settings: this.data.settings, reviews: this.data.reviews,
      quotes: this.data.quotes,
    }, null, 2);
    try {
      const parts = path.split('/'); parts.pop();
      await this.ensureFolder(parts.join('/'));
      this._lastWrittenPayload = payload;
      const adapter = this.app.vault.adapter;
      let f = this.app.vault.getAbstractFileByPath(path);
      if (f) {
        if (await this.app.vault.read(f) !== payload) await this.app.vault.modify(f, payload);
        return f;
      }
      // 索引未就绪但磁盘上文件已存在：直接走 adapter，避免 create 抛 “File already exists”
      if (await adapter.exists(path)) {
        const current = await adapter.read(path);
        if (current !== payload) await adapter.write(path, payload);
        return null;
      }
      f = await this.app.vault.create(path, payload);
      return f;
    } catch (e) {
      new Notice(PLUGIN_NAME + ': 写入本地数据失败 ' + path + ' — ' + (e && e.message || e));
      return null;
    }
  }

  // 返回 true 表示确实从库内文件读到了数据
  async onVaultDataFileModified(file) {
    try {
      if (!file || file.path !== this.dataPath()) return;
      const raw = await this.app.vault.read(file);
      if (raw === this._lastWrittenPayload) return;   // 自己写的，忽略
      if (this._externalLoadTimer) clearTimeout(this._externalLoadTimer);
      this._externalLoadTimer = setTimeout(async () => {
        try {
          const parsed = parseVaultJson(raw);
          const d = parsed.data;
          if (!d || !Array.isArray(d.tasks)) return;
          this.data.tasks = d.tasks.map(normTask).filter(Boolean);
          this.data.settings = normSettings(d.settings);
          this.data.reviews = (d.reviews && typeof d.reviews === 'object' && !Array.isArray(d.reviews)) ? d.reviews : {};
          this.data.quotes = (d.quotes && typeof d.quotes === 'object' && !Array.isArray(d.quotes)) ? d.quotes : {};
          UI_LANG = resolveLang(this.data.settings.uiLang);
          await this.saveData(this.data);
          this.notifyAll();
          new Notice(PLUGIN_NAME + ': 已载入外部同步的改动');
        } catch (e) { console.warn(PLUGIN_NAME + ': 外部数据载入失败', e); }
      }, 600);
    } catch (e) { console.warn(PLUGIN_NAME + ': 监听数据文件失败', e); }
  }

  async loadVaultData() {
    const path = this.dataPath();
    let f = null, raw = '';
    try {
      f = this.app.vault.getAbstractFileByPath(path);
      if (f) raw = await this.app.vault.read(f);
      // 启动早期索引可能还没有这个文件，但磁盘上已经存在：直接用 adapter 读
      else if (await this.app.vault.adapter.exists(path)) raw = await this.app.vault.adapter.read(path);
    } catch (e) { /* 读不到就走迁移分支 */ }
    if (!raw) {
      // 首次安装：把插件目录 data.json 里的现有数据迁移成库内文件
      await this.writeVaultData();
      return false;
    }
    try {
      const parsed = parseVaultJson(raw);
      const d = parsed.data;
      if (!d || typeof d !== 'object' || !Array.isArray(d.tasks)) return false;
      if (parsed.repaired) {
        new Notice(PLUGIN_NAME + ': 本地数据文件有 Git 冲突标记，已按本地版本读取。请在 Git 中合并后再改动事项，避免覆盖另一端的数据');
      }
      this.data.tasks = d.tasks.map(normTask).filter(Boolean);
      this.data.settings = normSettings(d.settings);
      this.data.reviews = (d.reviews && typeof d.reviews === 'object' && !Array.isArray(d.reviews))
        ? d.reviews : {};
      this.data.quotes = (d.quotes && typeof d.quotes === 'object' && !Array.isArray(d.quotes))
        ? d.quotes : {};
      UI_LANG = resolveLang(this.data.settings.uiLang);
      await this.saveData(this.data);   // 同步插件目录缓存，保证下次启动兜底
      return true;
    } catch (e) {
      new Notice(PLUGIN_NAME + ': 本地数据文件解析失败，已保留原数据 — ' + (e && e.message || e));
      return false;
    }
  }

  async reloadVaultData() {
    const ok = await this.loadVaultData();
    UI_LANG = resolveLang(this.data.settings.uiLang);
    this.notifyAll();
    new Notice(ok ? PLUGIN_NAME + ': 已从本地数据文件重新载入' : PLUGIN_NAME + ': 已把当前数据写入本地文件');
    return ok;
  }

  // Export tasks to a JSON file inside the vault
  async exportTasksBackup() {
    const parts = this.dataPath().split('/');
    parts.pop();
    const dir = parts.join('/');
    const name = 'quadrant-todo-backup-' + today() + '-' + Date.now().toString(36) + '.json';
    const path = dir ? dir + '/' + name : name;
    try {
      await this.ensureFolder(dir);
      await this.app.vault.create(path, JSON.stringify(this.data.tasks, null, 2));
      new Notice(t('已导出任务备份：') + path);
      return path;
    } catch (e) {
      new Notice(t('导出失败：') + (e && e.message || e));
      return null;
    }
  }

  // 从每日详情笔记（托管区块里的 - [ ] / - [x]）反向导入事项
  async importFromDailyNotes() {
    const folder = cleanVaultFolder(this.data.settings.dailyFolder);
    let dir = null;
    try { dir = this.app.vault.getAbstractFileByPath(folder); } catch (e) { /* noop */ }
    const files = dir && Array.isArray(dir.children)
      ? dir.children.filter(x => /\.md$/i.test(x.path || x.name || '')) : [];
    let added = 0;
    for (const f of files) {
      const m = /(^|\/)(\d{4}-\d{2}-\d{2})\.md$/i.exec(f.path || f.name || '');
      if (!m) continue;
      const date = m[2];
      let text = '';
      try { text = await this.app.vault.read(f); } catch (e) { continue; }
      const b = /<!-- qt-daily:start -->([\s\S]*?)<!-- qt-daily:end -->/.exec(text);
      if (!b) continue;
      let q = 0;
      b[1].split('\n').forEach(line => {
        const h = /^###\s+\S+\s+Q([1-4])/.exec(line.trim()) || /^>\s*\[!qt-q([1-4])\]/.exec(line.trim());
        if (h) { q = Number(h[1]); return; }
        const rawLine = line.replace(/<!--\s*qt-task:[^>]+-->/g, '').trim();
        const tm = /^\s*(?:>\s*)?-\s+\[([ xX])\]\s+(.+)$/.exec(rawLine);
        if (!tm || !q) return;
        const title = tm[2].trim();
        if (!title || title === '（无）' || title === '(none)') return;
        if (this.data.tasks.some(t => t.title === title && t.start === date && t.end === date)) return;
        this.data.tasks.push({
          id: uid(), title, quadrant: q, start: date, end: date,
          note: '', done: tm[1].toLowerCase() === 'x', createdAt: Date.now(),
        });
        added++;
      });
    }
    if (added) await this.persist();
    new Notice(PLUGIN_NAME + ': 从每日详情笔记导入 ' + added + ' 条事项');
    return added;
  }

  /* ---------------- 每日详情笔记 ----------------
   * 每个日期一个 .md 文件，放在设置里指定的库内目录。
   * 只接管 <!-- qt-daily:start --> … <!-- qt-daily:end --> 之间的区块，
   * 用户在笔记里写的其它内容不会被覆盖。
   * ------------------------------------------------ */
  dailyNotePath(date) {
    const f = cleanVaultFolder(this.data.settings.dailyFolder);
    return (f ? f + '/' : '') + date + '.md';
  }

  async dailyBlock(date) {
    const s = this.data.settings;
    const quads = s.quads;
    const all = this.data.tasks.filter(t =>
      t.start && t.end && t.start <= date && t.end >= date);
    const done = all.filter(t => t.done).length;
    const mk = s.showHolidays === false ? '' : marksText(date);
    const L = [];
    L.push('<!-- qt-daily:start -->');
    L.push('## ' + PLUGIN_NAME + ' · ' + date + (UI_LANG === 'en' ? ' ' : ' 周') + weekdayCn(date));
    L.push('');
    L.push('> 🌱 ' + await this.ensureQuote(date));
    L.push('');
    L.push('> **' + tr('当日概览', 'Daily overview') + '**');
    L.push('>');
    L.push('> ' + (UI_LANG === 'en' ? 'Total ' + all.length + ' · Done ' + done + ' · Completion ' : '共 ' + all.length + ' 项 · 已完成 ' + done + ' 项 · 完成率 ') +
      (all.length ? Math.round(done / all.length * 100) : 0) + '%' +
      (mk ? ' · ' + mk : ''));
    L.push('');
    quads.forEach(q => {
      const items = all.filter(t => t.quadrant === q.id)
        .sort((a, b) => Number(a.done) - Number(b.done) || a.createdAt - b.createdAt);
      L.push('> [!qt-q' + q.id + '] ' + q.emoji + ' Q' + q.id + ' · ' + qname(q) + (UI_LANG === 'en' ? ' (' + qaxis(q) + ') ' : '（' + qaxis(q) + '）') + '[' + items.length + ']');
      if (!items.length) L.push('> - ' + tr('（无）', '(None)'));
      items.forEach(t => {
        const clock = t.done && t.doneAt ? formatClock(t.doneAt) : '';
        L.push('> - [' + (t.done ? 'x' : ' ') + '] ' + t.title +
          (clock ? (UI_LANG === 'en' ? ' (done ' + clock + ')' : '（完成 ' + clock + '）') : '') +
          ' <!-- qt-task:' + t.id + ' -->');
        const meta = [];
        if (t.start !== t.end) meta.push(t.start + ' → ' + t.end);
        if (t.note) meta.push(t.note.replace(/\n/g, ' '));
        if (meta.length) L.push('>     - ' + meta.join(' · '));
      });
      L.push('');
    });
    const r = this.data.reviews[date];
    L.push('### 📝 ' + tr('今日复盘', 'Daily review'));
    L.push('');
    if (r && (r.score || r.good || r.bad || r.next)) {
      L.push('**' + tr('完成度', 'Rating') + '**：' + '★'.repeat(Number(r.score) || 0) +
        '☆'.repeat(5 - (Number(r.score) || 0)) + '  ' + (Number(r.score) || 0) + '/5');
      L.push('');
      [[tr('做得好', 'What went well'), r.good], [tr('待改进', 'To improve'), r.bad], [tr('明日重点', 'Tomorrow'), r.next]].forEach(pair => {
        if (pair[1]) L.push('**' + pair[0] + '**：' + String(pair[1]).replace(/\n/g, ' / '));
      });
    } else {
      L.push('- ' + tr('（未填写复盘）', '(No review yet)'));
    }
    L.push('');
    L.push('<!-- qt-daily:end -->');
    return L.join('\n');
  }

  async ensureFolder(folder) {
    if (!folder) return;
    const parts = folder.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? cur + '/' + part : part;
      let exists = null;
      try { exists = this.app.vault.getAbstractFileByPath(cur); } catch (e) { /* noop */ }
      if (!exists) {
        try { await this.app.vault.createFolder(cur); } catch (e) { /* 已存在则忽略 */ }
      }
    }
  }

  /* ---------------- 每日鼓励语：联网获取 + 当天缓存 ---------------- */

  quoteFor(date) {
    const q = this.data.quotes && this.data.quotes[date];
    if (q && q.text) return q.text;
    return encouragementFor(date);
  }

  async ensureQuote(date) {
    if (!this.data.quotes) this.data.quotes = {};
    const cached = this.data.quotes[date];
    if (cached && cached.text) {
      // 离线兜底句 10 分钟后允许重试联网
      if (!cached.offline || Date.now() - (cached.at || 0) < 10 * 60 * 1000) return cached.text;
    }
    if (this._quotePending && this._quotePending[date]) return this._quotePending[date];
    const job = (async () => {
      let item = null;
      try { item = await this.fetchOnlineQuote(date); } catch (e) { item = null; }
      if (item && item.text) {
        this.data.quotes[date] = { text: item.text, source: item.source || '', at: Date.now() };
      } else {
        this.data.quotes[date] = { text: encouragementFor(date), source: 'local', offline: true, at: Date.now() };
      }
      this.pruneQuotes();
      this.saveData(this.data).catch(() => {});
      this.writeVaultData();
      return this.data.quotes[date].text;
    })();
    this._quotePending = this._quotePending || {};
    this._quotePending[date] = job;
    try { return await job; } finally { delete this._quotePending[date]; }
  }

  pruneQuotes() {
    const q = this.data.quotes || {};
    const keys = Object.keys(q).sort();
    while (keys.length > 90) delete q[keys.shift()];
  }

  async fetchOnlineQuote(date) {
    const recent = Object.entries(this.data.quotes || {})
      .filter(([d]) => d !== date)
      .slice(-10)
      .map(([, v]) => (v && v.text) || '')
      .filter(Boolean);
    const avoid = new Set(recent);
    let last = null;
    const deadline = Date.now() + 8000;
    for (let attempt = 0; attempt < 2 && Date.now() < deadline; attempt++) {
      const remain = Math.max(500, deadline - Date.now());
      const item = await Promise.race([
        this.requestQuoteOnce(),
        new Promise(res => setTimeout(() => res(null), remain)),
      ]);
      if (!item) break;
      last = item;
      if (!avoid.has(item.text)) return item;
    }
    return last;
  }

  async requestQuoteOnce() {
    const zh = UI_LANG !== 'en';
    const sources = zh ? [
      { url: 'https://v1.hitokoto.cn/?encode=json&c=k&c=d&c=i', pick: d => (d && d.hitokoto) || '' },
      { url: 'https://api.btstu.cn/yan/api.php?charset=utf-8&encode=json', pick: d => (d && d.text) || '' },
    ] : [
      { url: 'https://zenquotes.io/api/random', pick: d => (Array.isArray(d) && d[0] ? (d[0].q || '') + (d[0].a ? ' — ' + d[0].a : '') : '') },
      { url: 'https://api.quotable.io/random?tags=motivational', pick: d => (d && d.content ? d.content + (d.author ? ' — ' + d.author : '') : '') },
    ];
    for (const src of sources) {
      try {
        const res = await Promise.race([
          requestUrl({ url: src.url, throw: false }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
        ]);
        if (!res || res.status >= 400) continue;
        let data = null;
        try { data = res.json || JSON.parse(res.text || 'null'); } catch (e) { continue; }
        let text = String(src.pick(data) || '').replace(/\s+/g, ' ').trim();
        if (text.length < 6) continue;
        if (text.length > 120) text = text.slice(0, 118) + '…';
        return { text, source: src.url };
      } catch (e) { /* 尝试下一个来源 */ }
    }
    return null;
  }

  // 新建或更新某一天的笔记；已有笔记只替换托管区块
  dailyDateFromPath(path) {
    const folder = cleanVaultFolder(this.data.settings.dailyFolder);
    if (folder && !String(path).startsWith(folder + '/')) return '';
    const m = /(^|\/)(\d{4}-\d{2}-\d{2})\.md$/i.exec(String(path));
    return m ? m[2] : '';
  }

  onDailyFileModified(file) {
    if (!file || !/\.md$/i.test(file.path || '')) return;
    if (this.data.settings.autoSyncFromNotes === false) return;
    if (!this.dailyDateFromPath(file.path)) return;
    if (this._dailyWriteGuard && Date.now() - (this._dailyWriteGuard[file.path] || 0) < 5000) return;
    clearTimeout(this._noteSyncTimers[file.path]);
    this._noteSyncTimers[file.path] = setTimeout(() => {
      this.syncFromDailyNote(file.path).catch(() => {});
    }, 700);
  }

  async syncFromDailyNote(path) {
    const date = this.dailyDateFromPath(path);
    if (!date) return false;
    if (this._dailyWriteGuard && Date.now() - (this._dailyWriteGuard[path] || 0) < 5000) return false;
    let text = '';
    try { text = await this.app.vault.adapter.read(path); } catch (e) { return false; }
    const b = /<!-- qt-daily:start -->([\s\S]*?)<!-- qt-daily:end -->/.exec(text);
    if (!b) return false;
    const entries = [];
    let q = 0;
    b[1].split('\n').forEach(line => {
      const trim = line.trim();
      const h = /^###\s+\S+\s+Q([1-4])/.exec(trim) || /^>\s*\[!qt-q([1-4])\]/.exec(trim);
      if (h) { q = Number(h[1]); return; }
      const idm = /<!--\s*qt-task:([^\s>]+)\s*-->/.exec(line);
      const raw = line.replace(/<!--\s*qt-task:[^>]+-->/g, '').trim();
      const tm = /^\s*(?:>\s*)?-\s+\[([ xX])\]\s+(.+)$/.exec(raw);
      if (!tm || !q) return;
      const title = tm[2].trim();
      if (!title || title === '（无）' || title === '(none)') return;
      entries.push({ id: idm ? idm[1] : '', title, done: tm[1].toLowerCase() === 'x', q });
    });
    if (!entries.length) return false;
    let changed = false;
    for (const e of entries) {
      let task = e.id ? this.data.tasks.find(t => t.id === e.id) : null;
      if (!task) task = this.data.tasks.find(t => t.title === e.title && t.start === date && t.end === date);
      if (task) {
        if (task.title !== e.title) { task.title = e.title; changed = true; }
        if (task.quadrant !== e.q) { task.quadrant = e.q; changed = true; }
        if (!!task.done !== e.done) {
          task.done = e.done;
          task.doneAt = e.done ? Date.now() : 0;
          changed = true;
        }
      } else {
        this.data.tasks.push({
          id: uid(), title: e.title, quadrant: e.q, start: date, end: date,
          note: '', done: e.done, doneAt: e.done ? Date.now() : 0, createdAt: Date.now(),
        });
        changed = true;
      }
    }
    if (changed) {
      const ae = document.activeElement;
      const editing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && ae.closest && ae.closest('.qt-root');
      // 用户正在输入时不要重绘视图，否则输入框会失焦
      if (editing) await this.saveQuiet(); else await this.persist();
    }
    return changed;
  }

  async ensureDailyClass(file) {
    if (!file) return;
    let text = '';
    try { text = await this.app.vault.read(file); } catch (e) { return; }
    const end = text.indexOf('\n---', 3);
    const head = end > 0 ? text.slice(0, end) : '';
    if (/quadrant-daily/.test(head)) return;
    try {
      await this.app.fileManager.processFrontMatter(file, (fm) => {
        const cc = fm.cssclasses;
        if (Array.isArray(cc)) {
          if (!cc.includes('quadrant-daily')) cc.push('quadrant-daily');
        } else if (typeof cc === 'string' && cc.trim()) {
          if (cc.split(/\s+/).indexOf('quadrant-daily') < 0) fm.cssclasses = cc + ' quadrant-daily';
        } else {
          fm.cssclasses = 'quadrant-daily';
        }
      });
    } catch (e) { /* noop */ }
  }

  async syncDailyNote(date) {
    const path = this.dailyNotePath(date);
    const block = await this.dailyBlock(date);
    const START = '<!-- qt-daily:start -->', END = '<!-- qt-daily:end -->';
    try {
      this._dailyWriteGuard = this._dailyWriteGuard || {};
      this._dailyWriteGuard[path] = Date.now();
      await this.ensureFolder(cleanVaultFolder(this.data.settings.dailyFolder));
      let file = this.app.vault.getAbstractFileByPath(path);
      if (!file) {
        const head = '---\ndate: ' + date + '\ntags: [quadrant-todo]\ncssclasses: quadrant-daily\n---\n\n';
        this._dailyWriteGuard[path] = Date.now();
        file = await this.app.vault.create(path, head + block + '\n');
        return file;
      }
      this._dailyWriteGuard[path] = Date.now();
      await this.ensureDailyClass(file);
      const old = await this.app.vault.read(file);
      if (old.indexOf(START) >= 0 && old.indexOf(END) >= 0) {
        const next = old.replace(/<!-- qt-daily:start -->[\s\S]*?<!-- qt-daily:end -->/, block);
        if (next !== old) { this._dailyWriteGuard[path] = Date.now(); await this.app.vault.modify(file, next); }
      } else {
        this._dailyWriteGuard[path] = Date.now();
        await this.app.vault.modify(file, old.replace(/\s*$/, '') + '\n\n' + block + '\n');
      }
      return file;
    } catch (e) {
      new Notice(PLUGIN_NAME + ': 写入每日详情失败 ' + path + ' — ' + (e && e.message || e));
      return null;
    }
  }

  // 事项变化（完成 / 改期 / 改名）后，把涉及的每一天的详情笔记都刷新
  async syncDailyForTask(task, oldStart, oldEnd) {
    if (!task || this.data.settings.autoSyncDaily === false) return;
    const dates = new Set();
    const addRange = (s, e) => {
      if (!s || !e) return;
      let d = s, guard = 0;
      while (d <= e && guard++ < 400) { dates.add(d); d = addDays(d, 1); }
    };
    addRange(oldStart, oldEnd);
    addRange(task.start, task.end);
    for (const d of Array.from(dates).sort()) await this.syncDailyNote(d);
  }

  // 给所有已有事项 / 复盘的日期批量补建笔记（设置页按钮用）
  async syncAllDailyNotes() {
    const dates = new Set(Object.keys(this.data.reviews || {}));
    this.data.tasks.forEach(t => {
      if (!t.start || !t.end) return;
      let d = t.start, guard = 0;
      while (d <= t.end && guard++ < 400) { dates.add(d); d = addDays(d, 1); }
    });
    let n = 0;
    for (const d of Array.from(dates).sort()) {
      if (await this.syncDailyNote(d)) n++;
    }
    new Notice(PLUGIN_NAME + ': 已同步 ' + n + ' 天的详情笔记');
    return n;
  }

  async openDailyNote(date) {
    const file = await this.syncDailyNote(date);
    if (!file) return;
    try {
      const ws = this.app.workspace;
      const leaf = ws.getLeaf('tab');
      if (leaf && typeof leaf.openFile === 'function') await leaf.openFile(file);
      else await ws.openLinkText(this.dailyNotePath(date), '', true);
    } catch (e) {
      new Notice(PLUGIN_NAME + ': 无法打开笔记 — ' + (e && e.message || e));
    }
  }

  // 联动核心：数据变化后重绘所有已打开的视图（保留各自 state）
  notifyAll() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE) || [];
    for (const leaf of leaves) {
      const v = leaf.view;
      if (v && typeof v.refresh === 'function') v.refresh();
    }
  }

  async activateView() {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      let n;
      try { n = ws.getLeaf('tab'); } catch (e) { n = ws.getLeaf(true); }
      if (!n) return;
      await n.setViewState({ type: VIEW_TYPE, active: true });
      leaf = n;
    }
    ws.revealLeaf(leaf);
  }

  quadByKey(key) {
    return this.data.settings.quads.find(q => q.key === key) || this.data.settings.quads[1];
  }
  quadById(id) {
    const n = Number(id);
    if (n === 0) return { id: 0, key: 'qnone', emoji: '▫️', color: '#95a5a6', name: tr('未归属', 'Unassigned'), axis: '' };
    return this.data.settings.quads.find(q => q.id === n) || this.data.settings.quads[1];
  }

  // 把自定义象限配色写到指定容器，视图与弹窗共用（弹窗不在视图 DOM 内）
  applyQuadColors(target) {
    if (!target) return;
    this.data.settings.quads.forEach(q => {
      target.style.setProperty('--qt-' + q.key, q.color);
      target.style.setProperty('--qt-' + q.key + '-soft', hexToRgba(q.color, 0.16));
    });
  }
};

/* ---------------- 任务编辑弹窗 ---------------- */

class QTTaskModal extends Modal {
  constructor(app, plugin, existing, defaults) {
    super(app);
    this.plugin = plugin;
    this.existing = existing || null;
    const s = plugin.data.settings;
    this.draft = Object.assign({
      title: '', quadrant: s.defaultQuadrant,
      start: today(), end: today(), note: '', done: false,
    }, existing ? Object.assign({}, existing) : {}, defaults || {});
    const _q = Number(this.draft.quadrant);
    this.draft.quadrant = (Number.isFinite(_q) && _q >= 0 && _q <= 4) ? _q : s.defaultQuadrant;
    // “仅当天”以打开弹窗时所在的日期为准，而不是系统今天
    this.anchorDate = (this.existing && this.existing.start) || this.draft.start || today();
    this.dayLock = (!this.existing && defaults && /^\d{4}-\d{2}-\d{2}$/.test(String(defaults.dayLock || '')))
      ? String(defaults.dayLock) : '';
    this.isNewSingleDay = !this.existing && !!this.draft.start;
  }

  onOpen() {
    this.titleEl.textContent = this.existing ? tr('编辑事项', 'Edit task') : tr('新建事项', 'New task');
    const c = this.contentEl;
    c.innerHTML = '';
    c.classList.add('qt-modal');
    this.plugin.applyQuadColors(c);

    const field = (label, node) => {
      const w = el('div', 'qt-field');
      w.appendChild(el('label', 'qt-label', label));
      w.appendChild(node);
      c.appendChild(w);
      return w;
    };

    // 标题
    const title = el('input', 'qt-input');
    title.type = 'text';
    title.placeholder = tr('要做什么？', 'What to do?');
    title.value = this.draft.title || '';
    field(tr('事项标题', 'Title'), title);
    setTimeout(() => title.focus(), 30);

    // 四象限级别（必选）
    const picker = el('div', 'qt-picker');
    const opts = [];
    let noQuad = null;
    this.plugin.data.settings.quads.forEach(q => {
      const b = el('button', 'qt-pick qt-' + q.key);
      b.type = 'button';
      b.appendChild(el('span', 'qt-pick-emoji', q.emoji));
      const tx = el('span', 'qt-pick-txt');
      tx.appendChild(el('strong', null, 'Q' + q.id + ' ' + qname(q)));
      tx.appendChild(el('small', null, qaxis(q)));
      b.appendChild(tx);
      b.addEventListener('click', () => {
        this.draft.quadrant = q.id;
        if (noQuad) noQuad.checked = false;
        opts.forEach(o => o.classList.remove('is-active'));
        b.classList.add('is-active');
      });
      if (q.id === this.draft.quadrant) b.classList.add('is-active');
      opts.push(b);
      picker.appendChild(b);
    });
    field(tr('四象限级别（可选）', 'Quadrant (optional)'), picker);

    noQuad = el('input');
    noQuad.type = 'checkbox';
    noQuad.checked = this.draft.quadrant === 0;
    const noQuadRow = el('label', 'qt-checkrow');
    noQuadRow.appendChild(noQuad);
    noQuadRow.appendChild(el('span', null, tr('暂不归属四象限（未安排）', 'No quadrant (unscheduled)')));
    noQuad.addEventListener('change', () => {
      if (!noQuad.checked) return;
      this.draft.quadrant = 0;
      opts.forEach(o => o.classList.remove('is-active'));
    });
    c.appendChild(noQuadRow);

    // 仅今天：勾选后不用再选起止日期
    const onlyToday = el('input');
    onlyToday.type = 'checkbox';
    onlyToday.checked = this.existing
      ? (!!this.existing.start && this.existing.start === this.anchorDate && this.existing.end === this.anchorDate)
      : this.isNewSingleDay;
    const onlyRow = el('label', 'qt-checkrow');
    onlyRow.appendChild(onlyToday);
    onlyRow.appendChild(el('span', null, tr('仅当天（不用选时间段）', 'Single day (no date range)')));
    c.appendChild(onlyRow);

    // 起止日期（留空 = 未安排，会停在下方的收件箱里）
    const row = el('div', 'qt-row');
    const sField = qtDateField(this.draft.start || '', this.plugin.data.settings.weekStart, this.dayLock ? { fixed: this.dayLock } : {});
    const eField = qtDateField(this.draft.end || '', this.plugin.data.settings.weekStart, this.dayLock ? { min: this.dayLock } : {});
    const sIn = sField.input;
    const eIn = eField.input;
    const sWrap = el('div', 'qt-col'); sWrap.appendChild(el('small', 'qt-sub', tr('开始', 'Start'))); sWrap.appendChild(sField.wrap);
    const eWrap = el('div', 'qt-col'); eWrap.appendChild(el('small', 'qt-sub', tr('结束（同开始=单日）', 'End (same as start = single day)'))); eWrap.appendChild(eField.wrap);
    row.appendChild(sWrap); row.appendChild(eWrap);
    const dateField = field(tr('起止日期（留空＝未安排；结束晚于开始即在月历上显示横条）', 'Dates (blank = unscheduled; end after start shows a bar)'), row);
    if (this.dayLock) {
      c.appendChild(el('div', 'qt-daylock', tr(
        '当日视图新建：开始日期固定为 ' + this.dayLock + '，结束日期可选当天或之后',
        'Day view: start is fixed to ' + this.dayLock + '; end can be that day or later'
      )));
    }

    const hint = el('div', 'qt-hint', '');
    c.appendChild(hint);
    const refreshHint = () => {
      if (onlyToday.checked) {
        hint.textContent = this.anchorDate === today()
          ? tr('仅今天 · 只安排在今天，不需要选择时间段', 'Today only · scheduled for today, no date range needed')
          : tr('仅 ' + this.anchorDate + ' · 只安排在这一天，不需要选择时间段', 'Single day · ' + this.anchorDate + ' only, no date range needed');
        return;
      }
      if (!sIn.value) {
        hint.textContent = tr('未安排 · 事项会停在下方的「未安排」区，拖到日历上即可排期', 'Unscheduled · stays in the backlog; drag onto the calendar to schedule');
        return;
      }
      const n = diffDays(sIn.value, eIn.value || sIn.value);
      hint.textContent = n > 0
        ? tr('跨 ' + (n + 1) + ' 天 · 将在月历中以横条显示', 'Spans ' + (n + 1) + ' days · shown as a bar on the calendar')
        : (n === 0
          ? tr('单日事项 · 显示在该日期格内', 'Single day · shown in that date cell')
          : tr('结束早于开始，保存时会自动交换', 'End is before start; they will be swapped on save'));
    };
    sIn.addEventListener('change', refreshHint);
    eIn.addEventListener('change', refreshHint);
    refreshHint();

    const syncToday = () => {
      dateField.style.display = onlyToday.checked ? 'none' : '';
      if (onlyToday.checked) { sIn.value = this.anchorDate; eIn.value = this.anchorDate; }
      refreshHint();
    };
    onlyToday.addEventListener('change', syncToday);
    syncToday();

    // 循环频率：每天 / 每周 / 每月 / 每年；为每个发生日生成独立事项
    const repeat = el('select', 'qt-input');
    [['none', tr('不循环', 'Does not repeat')], ['daily', tr('每天', 'Daily')], ['weekly', tr('每周', 'Weekly')], ['monthly', tr('每月', 'Monthly')], ['yearly', tr('每年', 'Yearly')]].forEach(([v, label]) => {
      const o = el('option', null, label); o.value = v; repeat.appendChild(o);
    });
    repeat.value = (this.existing && this.existing.repeat) || (this.draft && this.draft.repeat) || 'none';
    if (this.existing && this.existing.seriesId) repeat.disabled = true;
    const repeatWrap = el('div', 'qt-col');
    repeatWrap.appendChild(el('small', 'qt-sub', tr('循环频率', 'Repeat')));
    repeatWrap.appendChild(repeat);
    c.appendChild(repeatWrap);

    let scopeCtl = null;
    if (this.existing && this.existing.seriesId) {
      const scopeRow = el('div', 'qt-row');
      const sc = el('select', 'qt-input');
      [['single', tr('仅修改这一天', 'This occurrence only')], ['series', tr('修改整个循环系列', 'Whole repeating series')]].forEach(([v, label]) => {
        const o = el('option', null, label); o.value = v; sc.appendChild(o);
      });
      scopeCtl = sc;
      const scWrap = el('div', 'qt-col');
      scWrap.appendChild(el('small', 'qt-sub', tr('应用范围', 'Apply to')));
      scWrap.appendChild(sc);
      scopeRow.appendChild(scWrap);
      c.appendChild(scopeRow);
    }

    const untilField = qtDateField(
      this.draft.repeatUntil || addDays(this.draft.start || this.anchorDate || today(), 30),
      this.plugin.data.settings.weekStart,
      {}
    );
    untilField.input.placeholder = 'YYYY-MM-DD';
    const untilWrap = el('div', 'qt-col');
    untilWrap.appendChild(el('small', 'qt-sub', tr('重复至（最多 366 次）', 'Repeat until (max 366 occurrences)')));
    untilWrap.appendChild(untilField.wrap);
    untilWrap.style.display = repeat.value !== 'none' && !(this.existing && this.existing.seriesId) ? '' : 'none';
    c.appendChild(untilWrap);

    repeat.addEventListener('change', () => {
      untilWrap.style.display = repeat.value !== 'none' && !(this.existing && this.existing.seriesId) ? '' : 'none';
    });

    // 备注
    const note = el('textarea', 'qt-input qt-textarea');
    note.placeholder = tr('备注（可选）', 'Notes (optional)');
    note.value = this.draft.note || '';
    field(tr('备注', 'Notes'), note);

    // 按钮
    const actions = el('div', 'qt-actions');
    if (this.existing) {
      const del = el('button', 'qt-btn qt-btn-danger', tr('删除', 'Delete'));
      del.type = 'button';
      del.addEventListener('click', async () => {
        if (this.existing.seriesId) {
          const choice = await qtConfirmChoice(
            tr('「' + this.existing.title + '」属于循环系列，要删除哪一部分？', '"' + this.existing.title + '" is part of a repeating series. What should be deleted?'),
            [
              { label: tr('仅删除这一天', 'This day only'), value: 'one' },
              { label: tr('删除整个循环系列', 'The whole series'), value: 'all', danger: true },
            ],
            { title: tr('删除循环事项', 'Delete repeating task') }
          );
          if (!choice) return;
          const arr = this.plugin.data.tasks;
          if (choice === 'all') {
            this.plugin.data.tasks = arr.filter(t => t.seriesId !== this.existing.seriesId);
          } else {
            const i = arr.findIndex(t => t.id === this.existing.id);
            if (i >= 0) arr.splice(i, 1);
          }
          this.plugin.persist();
          this.close();
          new Notice(tr('循环事项已删除', 'Repeating task deleted'));
          return;
        }
        const ok = await qtConfirm(
          tr('确定删除事项「' + this.existing.title + '」？', 'Delete task "' + this.existing.title + '"?'),
          { danger: true, title: tr('删除事项', 'Delete task'), confirmText: tr('删除', 'Delete') }
        );
        if (!ok) return;
        const arr = this.plugin.data.tasks;
        const i = arr.findIndex(t => t.id === this.existing.id);
        if (i >= 0) arr.splice(i, 1);
        this.plugin.persist();
        this.close();
        new Notice(tr('事项已删除', 'Task deleted'));
      });
      actions.appendChild(del);
    }
    actions.appendChild(el('span', 'qt-spacer'));
    const cancel = el('button', 'qt-btn', tr('取消', 'Cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', () => this.close());
    actions.appendChild(cancel);
    const save = el('button', 'qt-btn qt-btn-primary', tr('保存', 'Save'));
    save.type = 'button';
    save.addEventListener('click', () => this.commit(title, sIn, eIn, note, onlyToday, repeat, untilField.input, scopeCtl));
    actions.appendChild(save);
    c.appendChild(actions);

    title.addEventListener('keydown', e => {
      if (e.key === 'Enter') this.commit(title, sIn, eIn, note, onlyToday, repeat, untilField.input, scopeCtl);
    });
    setTimeout(() => { try { title.focus(); } catch (e) {} }, 60);
  }

  commit(title, sIn, eIn, note, onlyToday, repeatCtl, untilCtl, scopeCtl) {
    const t = title.value.trim();
    if (!t) { new Notice(tr('请填写事项标题', 'Please enter a task title')); title.focus(); return; }
    const oldStart = this.existing ? this.existing.start : '';
    const oldEnd = this.existing ? this.existing.end : '';
    let start, end;
    if (onlyToday && onlyToday.checked) {
      // 仅当天：固定为打开弹窗时所在的日期单日
      start = this.anchorDate; end = start;
    } else {
      start = String(sIn.value || '').trim();
      end = String(eIn.value || '').trim();
      if (!start) {
        start = ''; end = '';                 // 未安排
      } else {
        if (!end) end = start;
        if (end < start) { const tmp = start; start = end; end = tmp; }
      }
    }
    const isoOk = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v + 'T00:00:00').getTime());
    if (!isoOk(start)) start = '';
    if (!isoOk(end)) end = start;
    const _q = Number(this.draft.quadrant);
    const quadrant = (_q >= 1 && _q <= 4) ? _q : 0;
    if (quadrant === 0) { start = ''; end = ''; }
    if (quadrant !== 0 && !onlyToday.checked && (!start || !end)) {
      new Notice(tr('请填写日期，或勾选「仅当天」/「暂不归属四象限」', 'Please fill in the date, or choose Single day / No quadrant'));
      return;
    }
    if (quadrant !== 0 && this.dayLock) {
      start = this.dayLock;
      if (!end || end < start) end = start;
    }
    const freq = repeatCtl ? String(repeatCtl.value || 'none') : 'none';
    const repeatOn = ['daily', 'weekly', 'monthly', 'yearly'].indexOf(freq) >= 0;
    if (repeatOn && quadrant === 0) {
      new Notice(tr('循环事项需要先选择一个四象限', 'A repeating task needs a quadrant'));
      return;
    }
    if (this.existing && this.existing.seriesId && scopeCtl && scopeCtl.value === 'series') {
      const sid = this.existing.seriesId;
      this.plugin.data.tasks.forEach(x => {
        if (x.seriesId !== sid) return;
        x.title = t;
        x.quadrant = quadrant;
        x.note = note.value.trim();
        if (repeatOn) { x.repeat = freq; x.seriesId = sid; }
        else { delete x.repeat; delete x.seriesId; }
      });
      this.plugin.persist();
      this.close();
      new Notice(tr('循环系列已更新', 'Repeating series updated'));
      return;
    }
    if (repeatOn && (!this.existing || !this.existing.seriesId)) {
      if (!start) {
        new Notice(tr('请填写循环的开始日期', 'Please fill in the start date for the repeat'));
        return;
      }
      let until = String((untilCtl && untilCtl.value) || '').trim() || addDays(start, 30);
      if (!isoOk(until)) until = addDays(start, 30);
      if (until < start) until = start;
      const dates = repeatDates(start, until, freq, 366);
      if (!dates.length) {
        new Notice(tr('循环区间内没有有效日期', 'The repeat range has no valid dates'));
        return;
      }
      const sid = (this.existing && this.existing.seriesId) || uid();
      const noteText = note.value.trim();
      let index = 0;
      if (this.existing) {
        Object.assign(this.existing, {
          title: t, quadrant, start: dates[0], end: dates[0], note: noteText,
          repeat: freq, seriesId: sid,
        });
        index = 1;
      }
      for (; index < dates.length; index++) {
        this.plugin.data.tasks.push({
          id: uid(), createdAt: Date.now() + index, title: t, quadrant,
          start: dates[index], end: dates[index], note: noteText, done: false, doneAt: 0,
          repeat: freq, seriesId: sid,
        });
      }
      this.plugin.persist();
      this.close();
      new Notice(tr('已创建 ' + dates.length + ' 条循环事项', 'Created ' + dates.length + ' repeating occurrences'));
      return;
    }
    const patch = {
      title: t, quadrant,
      start, end, note: note.value.trim(),
      done: !!this.draft.done,
      doneAt: this.draft.done ? (Number(this.draft.doneAt) || 0) : 0,
      repeat: this.existing ? (repeatOn ? freq : '') : '',
      seriesId: this.existing ? (repeatOn ? (this.existing.seriesId || '') : '') : '',
    };
    if (this.existing) {
      Object.assign(this.existing, patch);
    } else {
      this.plugin.data.tasks.push(Object.assign({ id: uid(), createdAt: Date.now() }, patch));
    }
    const task = this.existing || this.plugin.data.tasks[this.plugin.data.tasks.length - 1];
    this.plugin.persist();
    this.plugin.syncDailyForTask(task, oldStart, oldEnd);
    this.close();
  }

  onClose() { this.contentEl.innerHTML = ''; qtCloseDatePops(); }
}

/* ---------------- 主视图 ---------------- */

class QuadrantTodoView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    const n = new Date();
    this.state = {
      year: n.getFullYear(), month: n.getMonth() + 1,
      date: today(), mode: plugin.data.settings.defaultView || 'month',
    };
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return PLUGIN_NAME; }
  getIcon() { return 'calendar-days'; }
  async onOpen() { this.render(); }
  async onClose() { }

  refresh() { this.render(); }

  render() {
    const root = this.contentEl;
    root.innerHTML = '';
    root.classList.add('qt-root');
    this.applyColors(root);
    root.appendChild(this.buildToolbar());
    if (this.state.mode === 'month') root.appendChild(this.buildMonth());
    else if (this.state.mode === 'day') root.appendChild(this.buildDay());
    else if (this.state.mode === 'stats') root.appendChild(this.buildStats());
    else root.appendChild(this.buildYear());
    localize(root);
    if (this._focusQuickAdd) {
      this._focusQuickAdd = false;
      const inp = root.querySelector ? root.querySelector('.qt-quickadd-input') : null;
      if (inp && typeof inp.focus === 'function') {
        inp.focus();
        try { const n = String(inp.value || '').length; inp.setSelectionRange(n, n); } catch (e) { /* noop */ }
      }
    }
    // 当日详情打开/刷新时，把当天内容同步到库内的每日笔记
    if (this.state.mode === 'day' && this.plugin.data.settings.autoSyncDaily) {
      this.plugin.syncDailyNote(this.state.date);
    }
  }

  applyColors(root) {
    this.plugin.applyQuadColors(root);
  }

  setMode(mode) {
    if (mode === 'day' && !this.state.date) this.state.date = today();
    this.state.mode = mode;
    this.render();
  }

  shift(delta) {
    if (this.state.mode === 'year') {
      this.state.year += delta;
      this.render();
      return;
    }
    if (this.state.mode === 'day') {
      this.state.date = addDays(this.state.date, delta);
      const d = parseDate(this.state.date);
      this.state.year = d.getFullYear(); this.state.month = d.getMonth() + 1;
    } else {
      let m = this.state.month + delta, y = this.state.year;
      if (m < 1) { m = 12; y--; }
      if (m > 12) { m = 1; y++; }
      this.state.year = y; this.state.month = m;
    }
    this.render();
  }

  goToday() {
    const d = new Date();
    this.state.year = d.getFullYear();
    this.state.month = d.getMonth() + 1;
    this.state.date = today();
    this.render();
  }

  gotoDay(date) {
    this.state.date = date;
    const d = parseDate(date);
    this.state.year = d.getFullYear(); this.state.month = d.getMonth() + 1;
    this.state.mode = 'day';
    this.render();
  }

  visibleTasks() {
    const s = this.plugin.data.settings;
    return this.plugin.data.tasks.filter(t => s.showCompleted || !t.done);
  }
  tasksOn(date) {
    return this.visibleTasks().filter(t =>
      t.start && t.end && t.start <= date && t.end >= date);
  }
  tasksInMonth() {
    const { year: y, month: m } = this.state;
    const ms = monthStart(y, m), me = monthEnd(y, m);
    const scope = this.plugin.data.settings.statsScope;
    return this.plugin.data.tasks.filter(t => t.start && t.end && (
      scope === 'startInMonth' ? (t.start >= ms && t.start <= me) : (t.start <= me && t.end >= ms)
    ));
  }

  openTaskModal(existing, defaults) {
    qtCloseDatePops();
    new QTTaskModal(this.app, this.plugin, existing, defaults || {}).open();
  }
  toggleDone(task, ev) {
    if (ev) ev.stopPropagation();
    task.done = !task.done;
    task.doneAt = task.done ? Date.now() : 0;
    this.plugin.persist();
    this.plugin.syncDailyForTask(task);
  }

  /* ---- 工具条 ---- */
  buildToolbar() {
    const bar = el('div', 'qt-toolbar');
    const row = el('div', 'qt-toolbar-row');

    const prev = el('button', 'qt-nav', '‹');
    prev.type = 'button'; prev.title = '上一个';
    prev.addEventListener('click', () => this.shift(-1));
    const next = el('button', 'qt-nav', '›');
    next.type = 'button'; next.title = '下一个';
    next.addEventListener('click', () => this.shift(1));

    const title = el('span', 'qt-title');
    if (this.state.mode === 'day') {
      title.textContent = this.state.date +
        (UI_LANG === 'en' ? ' ' : ' 周') + weekdayCn(this.state.date);
    } else if (this.state.mode === 'year') {
      title.textContent = UI_LANG === 'en' ? String(this.state.year) : this.state.year + ' 年';
    } else {
      title.textContent = monthLabel(this.state.year, this.state.month);
    }

    const todayBtn = el('button', 'qt-btn qt-btn-sm', '今天');
    todayBtn.type = 'button';
    todayBtn.addEventListener('click', () => this.goToday());

    row.appendChild(prev); row.appendChild(title); row.appendChild(next); row.appendChild(todayBtn);
    row.appendChild(el('span', 'qt-spacer'));

    const tabs = el('div', 'qt-tabs');
    [['month', '月视图'], ['day', '当日详情'], ['stats', '月度统计'], ['year', '年度统计']].forEach(([m, label]) => {
      const b = el('button', 'qt-tab' + (this.state.mode === m ? ' is-active' : ''), label);
      b.type = 'button';
      b.addEventListener('click', () => this.setMode(m));
      tabs.appendChild(b);
    });
    row.appendChild(tabs);

    const add = el('button', 'qt-btn qt-btn-primary', '+ 新建事项');
    add.type = 'button';
    add.addEventListener('click', () => {
      const d = this.state.mode === 'day' ? this.state.date : today();
      this.openTaskModal(null, { start: d, end: d, dayLock: this.state.mode === 'day' ? d : null });
    });
    row.appendChild(add);
    bar.appendChild(row);

    const hint = el('div', 'qt-toolbar-hint');
    hint.textContent = tr('点日期数字进入当日详情 · 点格子右上角 + 新建 · 事项可直接拖动改期，横条拖两端改时长 · 拖到下方「未安排」可取消排期 · 任一处修改，月历与详情实时联动', 'Click a date number for the day view · + on a cell adds a task · drag tasks to reschedule · drag bar edges to resize · drag below to unschedule · calendar and day view stay in sync');
    bar.appendChild(hint);
    return bar;
  }

  /* ---- 月视图 ---- */
  buildMonth() {
    const s = this.plugin.data.settings;
    const wrap = el('div', 'qt-month');

    const names = UI_LANG === 'en'
      ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      : ['日', '一', '二', '三', '四', '五', '六'];
    const head = el('div', 'qt-weekhead');
    for (let i = 0; i < 7; i++) {
      head.appendChild(el('div', 'qt-wh', UI_LANG === 'en'
        ? names[(s.weekStart + i) % 7]
        : '周' + names[(s.weekStart + i) % 7]));
    }
    wrap.appendChild(head);

    const weeks = buildWeeks(this.state.year, this.state.month, s.weekStart);
    const ym = this.state.year + '-' + pad(this.state.month);
    const todayStr = today();
    const all = this.visibleTasks();
    // 未安排（无日期）事项不进月历，停在下方的收件箱里
    const singles = all.filter(t => t.start && t.end && t.start === t.end);
    const spanning = all.filter(t => t.start && t.end && t.start !== t.end);

    weeks.forEach(week => {
      const block = el('div', 'qt-week');

      /* 1. 计算本周跨天分段 + 泳道 */
      const segs = [];
      spanning.forEach(t => {
        const ws = week[0], we = week[6];
        const a = t.start > ws ? t.start : ws;
        const b = t.end < we ? t.end : we;
        if (a > b) return;
        const colStart = week.indexOf(a) + 1;
        const span = diffDays(a, b) + 1;
        if (colStart < 1 || span < 1) return;
        segs.push({ t, colStart, span, cutL: t.start < a, cutR: t.end > b });
      });
      segs.sort((x, y) => x.colStart - y.colStart || y.span - x.span);
      const lanes = [];
      segs.forEach(sg => {
        let r = 0;
        while (lanes[r] !== undefined && lanes[r] > sg.colStart) r++;
        lanes[r] = sg.colStart + sg.span;
        sg.row = r + 1;
      });
      const laneCount = lanes.length;
      const dayRow = 1; // 横条与日期格共用同一网格行，横条靠 margin-top 分层

      /* 2. 横条与日期格放在【同一个 7 列、同一行】网格里，
         横条直接盖在日期格上方，不再另起一行；用 margin-top 分泳道。
         视觉上就是横铺在月历表格上的甘特条，列位仍严格对齐。 */
      block.style.gridTemplateColumns = 'repeat(7, minmax(0, 1fr))';
      block.style.gridTemplateRows = 'auto';

      /* 3. 日期格：为横条预留顶部空间，避免遮住日期数字和单日事项 */
      const cells = [];
      week.forEach((date, i) => {
        const cell = el('div', 'qt-day' +
          (date.startsWith(ym) ? '' : ' is-other') +
          (date === todayStr ? ' is-today' : ''));
        cell.dataset.date = date;
        cell.style.gridColumn = String(i + 1);
        cell.style.gridRow = String(dayRow);
        if (laneCount > 0) cell.style.paddingTop = (laneCount * 23 + 3) + 'px';

        const head2 = el('div', 'qt-day-head');
        const num = el('span', 'qt-daynum', String(parseDate(date).getDate()));
        num.title = '打开当日详情（' + date + '）';
        num.addEventListener('click', () => this.gotoDay(date));
        const plus = el('button', 'qt-plus', '+');
        plus.type = 'button'; plus.title = '在这天新建事项';
        plus.addEventListener('click', () => this.openTaskModal(null, { start: date, end: date }));
        head2.appendChild(num); head2.appendChild(plus);
        cell.appendChild(head2);

        // 节假日 / 节气（最多显示两个：放假状态优先，其次是节气或节日）
        const marks = s.showHolidays === false ? [] : dayMarks(date);
        if (marks.length) {
          const mk = el('div', 'qt-fest qt-fest-' + marks[0].kind,
            marks.slice(0, 2).map(x => markText(x.text)).join(' · '));
          mk.title = marks.map(x => markText(x.text)).join(' · ');
          cell.appendChild(mk);
          if (marks.some(x => x.kind === 'off' || x.kind === 'off-soft')) cell.classList.add('is-off');
          if (marks.some(x => x.kind === 'work')) cell.classList.add('is-work');
        }

        const list = el('div', 'qt-day-list');
        const items = singles.filter(t => t.start === date)
          .sort((a, b) => Number(a.done) - Number(b.done) || a.createdAt - b.createdAt);
        const lim = s.maxPerCell;
        items.slice(0, lim).forEach(t => list.appendChild(this.chip(t)));
        if (items.length > lim) {
          const more = el('div', 'qt-more', '+ 还有 ' + (items.length - lim) + ' 项');
          more.addEventListener('click', () => this.gotoDay(date));
          list.appendChild(more);
        }
        cell.appendChild(list);
        cell.addEventListener('dblclick', ev => {
          if (ev.target === cell || ev.target === list || ev.target === head2) {
            this.openTaskModal(null, { start: date, end: date });
          }
        });
        cells.push(cell);
        block.appendChild(cell);
      });

      /* 4. 跨天横条（同一网格、可拖动 / 可拉伸） */
      segs.forEach(sg => {
        const q = this.plugin.quadById(sg.t.quadrant);
        const bar = el('div', 'qt-bar qt-' + q.key + (sg.t.done ? ' is-done' : '') +
          (sg.cutL ? ' cut-l' : '') + (sg.cutR ? ' cut-r' : ''));
        bar.style.gridColumn = sg.colStart + ' / span ' + sg.span;
        bar.style.gridRow = String(dayRow);          // 与日期格同一行，覆盖在表格上
        bar.style.alignSelf = 'start';
        bar.style.marginTop = ((sg.row - 1) * 23 + 3) + 'px';
        bar.style.zIndex = String(3 + sg.row);
        const cb = el('input', 'qt-cb');
        cb.type = 'checkbox'; cb.checked = !!sg.t.done; cb.title = '标记完成';
        cb.addEventListener('click', ev => this.toggleDone(sg.t, ev));
        bar.appendChild(cb);
        bar.appendChild(el('span', 'qt-bar-txt',
          (sg.cutL ? '◀ ' : '') + sg.t.title + (sg.cutR ? ' ▶' : '')));
        // 只有真实端点才给拉伸手柄，避免误改被周边界截断的事项
        if (!sg.cutL) bar.appendChild(el('div', 'qt-bar-h h-l', ''));
        if (!sg.cutR) bar.appendChild(el('div', 'qt-bar-h h-r', ''));
        bar.title = sg.t.title + '｜' + sg.t.start + ' → ' + sg.t.end + '｜Q' + q.id + ' ' + qname(q) +
          '\n左右拖动改日期 · 拖两端改时长 · 点击编辑';

        // 悬停时高亮它覆盖的日期格，直观确认「对齐了哪几天」
        bar.addEventListener('pointerenter', () => {
          for (let k = sg.colStart - 1; k < sg.colStart - 1 + sg.span; k++) {
            if (cells[k]) cells[k].classList.add('is-span');
          }
        });
        bar.addEventListener('pointerleave', () => {
          cells.forEach(c => c.classList.remove('is-span'));
        });
        this.bindBarDrag(bar, sg, block);
        bar.addEventListener('click', ev => {
          if (ev.target.tagName === 'INPUT' ||
              (ev.target.classList && ev.target.classList.contains('qt-bar-h'))) return;
          if (bar.dataset.dragged === '1') { bar.dataset.dragged = '0'; return; }
          this.openTaskModal(sg.t);
        });
        block.appendChild(bar);
      });

      wrap.appendChild(block);
    });

    // 图例
    const legend = el('div', 'qt-legend');
    s.quads.forEach(q => {
      const i = el('span', 'qt-lg qt-' + q.key);
      i.appendChild(el('i', 'qt-dot'));
      i.appendChild(el('span', null, q.emoji + ' Q' + q.id + ' ' + qname(q)));
      legend.appendChild(i);
    });
    wrap.appendChild(legend);

    // 日历下方：未安排事项收件箱
    wrap.appendChild(this.buildBacklog());
    return wrap;
  }

  chip(t) {
    const q = this.plugin.quadById(t.quadrant);
    const c = el('div', 'qt-chip qt-' + q.key + (t.done ? ' is-done' : '') + (t.repeat ? ' is-repeat' : ''));
    const cb = el('input', 'qt-cb');
    cb.type = 'checkbox'; cb.checked = !!t.done; cb.title = '标记完成';
    cb.addEventListener('click', ev => this.toggleDone(t, ev));
    c.appendChild(cb);
    c.appendChild(el('span', 'qt-chip-txt', (t.repeat ? '↻ ' : '') + t.title));
    c.title = (t.repeat ? '↻ 循环\n' : '') + t.title + '\nQ' + q.id + ' ' + qname(q) + '｜' +
      (t.start ? (t.start + (t.end !== t.start ? ' → ' + t.end : '')) : '未安排') +
      '\n拖动可改期 · 点击编辑';
    this.bindChipDrag(c, t);
    c.addEventListener('click', ev => {
      if (ev.target === cb) return;
      if (c.dataset.dragged === '1') { c.dataset.dragged = '0'; return; }
      this.openTaskModal(t);
    });
    return c;
  }

  /* ---------------- 拖动排期 ---------------- */

  // 找出指针下最近的日期格 / 收件箱
  dropTarget(x, y) {
    const list = document.elementsFromPoint
      ? document.elementsFromPoint(x, y)
      : [document.elementFromPoint(x, y)];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !e.closest) continue;
      const box = e.closest('.qt-backlog');
      if (box) return { kind: 'backlog', node: box };
      const day = e.closest('.qt-day');
      if (day && day.dataset.date) return { kind: 'day', node: day, date: day.dataset.date };
    }
    return null;
  }

  dragTip(text, x, y) {
    let tip = document.querySelector('.qt-drag-tip');
    if (!tip) { tip = el('div', 'qt-drag-tip'); document.body.appendChild(tip); }
    tip.textContent = text;
    tip.style.left = (x + 14) + 'px';
    tip.style.top = (y - 30) + 'px';
  }
  killTip() { const t = document.querySelector('.qt-drag-tip'); if (t) t.remove(); }

  // 单日事项 / 未安排事项：拖到日期格排期，拖回收件箱取消排期
  bindChipDrag(chip, task) {
    let st = null;
    chip.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      if (ev.target && ev.target.tagName === 'INPUT') return;
      st = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, moved: false, ghost: null, target: null };
      try { chip.setPointerCapture(ev.pointerId); } catch (e) { /* noop */ }
    });
    chip.addEventListener('pointermove', ev => {
      if (!st || ev.pointerId !== st.id) return;
      const dx = ev.clientX - st.x, dy = ev.clientY - st.y;
      if (!st.moved) {
        if (Math.sqrt(dx * dx + dy * dy) < 5) return;
        st.moved = true;
        const r = chip.getBoundingClientRect();
        const g = chip.cloneNode(true);
        g.classList.add('qt-drag-ghost');
        g.style.width = r.width + 'px';
        document.body.appendChild(g);
        st.ghost = g;
        chip.classList.add('is-dragging');
        ev.preventDefault();
      }
      st.ghost.style.left = (ev.clientX + 10) + 'px';
      st.ghost.style.top = (ev.clientY - 12) + 'px';
      const hit = this.dropTarget(ev.clientX, ev.clientY);
      const node = hit && hit.node;
      if (st.target && st.target !== node) st.target.classList.remove('is-drop');
      st.target = node;
      if (node) node.classList.add('is-drop');
      this.dragTip(hit
        ? (hit.kind === 'backlog' ? '取消排期 → 未安排' : '排到 ' + hit.date)
        : '拖到日历日期或下方收件箱', ev.clientX, ev.clientY);
    });
    const end = ev => {
      if (!st || ev.pointerId !== st.id) return;
      const s2 = st; st = null;
      if (s2.ghost) s2.ghost.remove();
      chip.classList.remove('is-dragging');
      if (s2.target) s2.target.classList.remove('is-drop');
      this.killTip();
      if (!s2.moved) return;
      chip.dataset.dragged = '1';
      const hit = this.dropTarget(ev.clientX, ev.clientY);
      if (!hit) return;
      if (hit.kind === 'backlog') {
        if (task.start) { task.start = ''; task.end = ''; this.plugin.persist(); }
      } else if (hit.date !== task.start || task.end !== task.start) {
        task.start = hit.date; task.end = hit.date;
        this.plugin.persist();
      }
    };
    chip.addEventListener('pointerup', end);
    chip.addEventListener('pointercancel', end);
  }

  // 跨天横条：整体平移改期 / 拖左右端点改时长 / 拖到收件箱取消排期
  bindBarDrag(bar, sg, block) {
    const task = sg.t;
    bar.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      if (ev.target && ev.target.tagName === 'INPUT') return;
      const isHandle = ev.target && ev.target.classList &&
        ev.target.classList.contains('qt-bar-h');
      const mode = isHandle
        ? (ev.target.classList.contains('h-l') ? 'l' : 'r')
        : 'move';

      // 不能在这里 preventDefault/stopPropagation：会吞掉后续 click，
      // 导致单击横条无法打开编辑弹窗。真正的拖动在 onMove 里再阻止默认行为。
      const rects = Array.prototype.slice.call(block.querySelectorAll('.qt-day'))
        .map(c => c.getBoundingClientRect());
      const pitch = rects.length > 1
        ? (rects[1].left - rects[0].left)
        : (rects[0] ? rects[0].width + 4 : 100);
      const x0 = ev.clientX;
      const w0 = bar.getBoundingClientRect().width;
      const dur = diffDays(task.start, task.end);
      const grab = this.dropTarget(ev.clientX, ev.clientY);
      const grabDate = grab && grab.kind === 'day' ? grab.date : '';
      let d = 0, moved = false;

      bar.classList.add('is-dragging');
      // 不要在这里就关闭 pointer-events：否则单击时 mouseup/click 会落到下层日期格，
      // 事项的 click 处理器收不到事件，表现为“已有事项无法再次编辑”。
      // 等真正开始拖动后再关闭，让指针能命中下方日期格。

      const onMove = e => {
        if (!moved && Math.abs(e.clientX - x0) > 3) {
          moved = true;
          bar.style.pointerEvents = 'none';   // 拖动中让指针命中下方日期格
          if (e.cancelable) e.preventDefault();
        }
        const hit = this.dropTarget(e.clientX, e.clientY);
        if (mode === 'move' && grabDate && hit && hit.kind === 'day') {
          d = diffDays(grabDate, hit.date);
        } else {
          d = Math.round((e.clientX - x0) / pitch);
        }
        if (mode === 'move') {
          bar.style.transform = 'translateX(' + (d * pitch) + 'px)';
          this.dragTip(addDays(task.start, d) + ' → ' + addDays(task.end, d), e.clientX, e.clientY);
        } else if (mode === 'r') {
          const dd = Math.max(-dur, d);
          bar.style.width = Math.max(pitch - 6, w0 + dd * pitch) + 'px';
          this.dragTip('结束 → ' + addDays(task.start, dur + dd), e.clientX, e.clientY);
        } else {
          const dd = Math.min(dur, d);
          bar.style.transform = 'translateX(' + (dd * pitch) + 'px)';
          bar.style.width = Math.max(pitch - 6, w0 - dd * pitch) + 'px';
          this.dragTip('开始 → ' + addDays(task.start, dd), e.clientX, e.clientY);
        }
      };
      const finish = e => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        this.killTip();
        bar.classList.remove('is-dragging');
        bar.style.pointerEvents = '';
        bar.style.transform = '';
        bar.style.width = '';
        if (!moved) return;
        bar.dataset.dragged = '1';
        const hit = this.dropTarget(e.clientX, e.clientY);
        if (hit && hit.kind === 'backlog') {
          task.start = ''; task.end = '';
          this.plugin.persist();
          return;
        }
        if (mode === 'move') {
          if (!d) return;
          task.start = addDays(task.start, d);
          task.end = addDays(task.end, d);
        } else if (mode === 'r') {
          const dd = Math.max(-dur, d);
          if (!dd) return;
          task.end = addDays(task.start, dur + dd);
        } else {
          const dd = Math.min(dur, d);
          if (!dd) return;
          task.start = addDays(task.start, dd);
        }
        if (task.end < task.start) task.end = task.start;
        this.plugin.persist();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    });
  }

  /* ---- 未安排事项收件箱（日历下方） ---- */
  buildBacklog() {
    const items = this.visibleTasks().filter(t => !t.start || !t.end);
    const box = el('div', 'qt-backlog');
    const hd = el('div', 'qt-backlog-head');
    hd.appendChild(el('span', 'qt-backlog-title', '📥 未安排（' + items.length + '）'));
    hd.appendChild(el('span', 'qt-backlog-hint', '拖到上方日历任意日期即可排期；日历里的事项拖回这里可取消排期'));
    const add = el('button', 'qt-plus qt-plus-lg', '+');
    add.type = 'button'; add.title = '新建未安排事项';
    add.addEventListener('click', () => this.openTaskModal(null, { start: '', end: '' }));
    hd.appendChild(add);
    box.appendChild(hd);

    // 内联新建：输入 → 回车/点「添加」直接落成未安排事项，可连续录入
    box.appendChild(this.buildQuickAdd(this.plugin.data.settings));

    const list = el('div', 'qt-backlog-list');
    if (!items.length) {
      list.appendChild(el('div', 'qt-empty', '暂无未安排事项 · 在下方输入框回车添加，或把日历里的事项拖到这里'));
    }
    items.sort((a, b) => Number(a.done) - Number(b.done) || a.quadrant - b.quadrant || a.createdAt - b.createdAt)
      .forEach(t => list.appendChild(this.chip(t)));
    box.appendChild(list);
    return box;
  }

  /* ---- 收件箱内联新建行 ---- */
  buildQuickAdd(s) {
    const en = UI_LANG === 'en';
    const row = el('div', 'qt-quickadd');

    const input = el('input', 'qt-input qt-quickadd-input');
    input.type = 'text';
    input.value = this._quickDraft || '';
    input.placeholder = en
      ? 'New task — press Enter to add to inbox…'
      : '输入事项，回车加入未安排…';
    input.setAttribute('aria-label', en ? 'New unscheduled task' : '新建未安排事项');

    const quad = el('select', 'qt-quickadd-quad');
    quad.title = en ? 'Quadrant level' : '四象限级别';
    s.quads.forEach(q => {
      const o = el('option', null, q.emoji + ' Q' + q.id + ' ' + qname(q));
      o.value = String(q.id);
      quad.appendChild(o);
    });
    quad.value = String(this._quickQuadrant || s.defaultQuadrant);

    const quickDayLock = this.state.mode === 'day' ? this.state.date : '';
    const qDateField = qtDateField('', s.weekStart, quickDayLock ? { min: quickDayLock, max: quickDayLock } : {});
    const date = qDateField.input;
    date.classList.add('qt-quickadd-date');
    qDateField.wrap.classList.add('qt-quickadd-datewrap');
    date.title = en
      ? 'Optional: schedule right away (leave empty = inbox)'
      : '可选：直接排到某天（留空＝未安排）';
    date.setAttribute('aria-label', date.title);

    const submit = el('button', 'qt-btn qt-btn-sm qt-btn-primary qt-quickadd-add', en ? 'Add' : '添加');
    submit.type = 'button';
    const more = el('button', 'qt-btn qt-btn-sm qt-quickadd-more', en ? 'Details' : '详细');
    more.type = 'button';
    more.title = en ? 'Open full editor (notes, multi-day…)' : '打开完整编辑（备注、跨天…）';

    const commit = () => {
      const title = String(input.value || '').trim();
      if (!title) { input.focus(); return; }
      const q = Number(quad.value) || s.defaultQuadrant;
      let d0 = String(date.value || '').trim();
      let d = /^\d{4}-\d{2}-\d{2}$/.test(d0) ? d0 : '';
      if (this.state.mode === 'day' && d && d !== this.state.date) d = this.state.date;
      this.plugin.data.tasks.push({
        id: uid(), createdAt: Date.now(), title, quadrant: q,
        start: d, end: d, note: '', done: false,
      });
      this._quickDraft = '';
      this._quickQuadrant = q;
      input.value = '';
      date.value = '';
      this._focusQuickAdd = true;   // 重绘后把光标交还输入框，方便连续添加
      this.plugin.persist();
    };

    input.addEventListener('input', () => { this._quickDraft = input.value; });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { input.value = ''; this._quickDraft = ''; }
    });
    quad.addEventListener('change', () => { this._quickQuadrant = Number(quad.value); });
    submit.addEventListener('click', commit);
    more.addEventListener('click', () => this.openTaskModal(null, {
      start: '', end: '', quadrant: Number(quad.value) || s.defaultQuadrant,
      dayLock: this.state.mode === 'day' ? this.state.date : null,
    }));

    row.appendChild(input);
    row.appendChild(quad);
    row.appendChild(qDateField.wrap);
    row.appendChild(submit);
    row.appendChild(more);
    return row;
  }

  /* ---- 当日复盘（跟着日期存，自动保存，不打断输入） ---- */
  buildReview(date) {
    const all = this.plugin.data.reviews;
    const r = all[date] || (all[date] = { score: 0, good: '', bad: '', next: '', updatedAt: 0 });
    const box = el('div', 'qt-review');
    const hd = el('div', 'qt-review-head');
    hd.appendChild(el('span', 'qt-review-title', '📝 今日复盘'));
    hd.appendChild(el('span', 'qt-review-hint', '自动保存 · 仅属于 ' + date));
    const status = el('span', 'qt-review-status', '已保存');
    hd.appendChild(status);
    box.appendChild(hd);

    const scoreRow = el('div', 'qt-score-row');
    scoreRow.appendChild(el('span', 'qt-score-label', '今日完成度'));
    const stars = el('div', 'qt-stars');
    for (let i = 1; i <= 5; i++) {
      const b = el('button', 'qt-star' + (r.score >= i ? ' is-on' : ''), '★');
      b.type = 'button'; b.title = i + ' / 5';
      b.addEventListener('click', () => {
        r.score = (r.score === i ? 0 : i);
        r.updatedAt = Date.now();
        this.plugin.persist();
      });
      stars.appendChild(b);
    }
    scoreRow.appendChild(stars);
    scoreRow.appendChild(el('span', 'qt-score-txt', r.score ? r.score + ' / 5' : '未评分'));
    box.appendChild(scoreRow);

    const save = debounce(() => {
      r.updatedAt = Date.now();
      this.plugin.saveQuiet();           // 只落盘、不重绘，避免输入框失焦
      if (this.plugin.data.settings.autoSyncDaily) this.plugin.syncDailyNote(date);
      status.textContent = '已保存';
    }, 400);
    [['good', '✅ 做得好', '今天哪些事推进得不错？'],
     ['bad', '🔧 待改进', '哪里卡住了、下次怎么避免？'],
     ['next', '🎯 明日重点', '明天最重要的 1~3 件事']].forEach(([key, label, ph]) => {
      const w = el('div', 'qt-review-field');
      w.appendChild(el('label', 'qt-review-label', label));
      const ta = el('textarea', 'qt-review-input');
      ta.placeholder = ph;
      ta.value = r[key] || '';
      ta.addEventListener('input', () => {
        r[key] = ta.value;
        status.textContent = '输入中…';
        save();
      });
      w.appendChild(ta);
      box.appendChild(w);
    });
    return box;
  }

  /* ---- 年度统计 ---- */
  tasksInYear(y) {
    const ys = y + '-01-01', ye = y + '-12-31';
    return this.plugin.data.tasks.filter(t =>
      t.start && t.end && t.start <= ye && t.end >= ys);
  }

  buildYear() {
    const y = this.state.year;
    const quads = this.plugin.data.settings.quads;
    const tasks = this.tasksInYear(y);
    const wrap = el('div', 'qt-stats');

    const done = tasks.filter(t => t.done).length;
    const rate = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    const spanning = tasks.filter(t => t.start !== t.end).length;
    const reviews = this.plugin.data.reviews || {};
    const reviewDays = Object.keys(reviews).filter(d => {
      if (!d.startsWith(String(y))) return false;
      const r = reviews[d];
      return r && (r.score || r.good || r.bad || r.next);
    }).length;

    wrap.appendChild(el('div', 'qt-stats-cap',
      y + ' 年 · 全年统计（含跨月事项；月度趋势按开始日期计入月份）'));

    const cards = el('div', 'qt-kpi');
    [['事项总数', tasks.length, '项'], ['已完成', done, '项'],
     ['完成率', rate, '%'], ['跨天事项', spanning, '项'],
     ['复盘天数', reviewDays, '天']].forEach(([label, val, unit]) => {
      const c = el('div', 'qt-kpi-card');
      c.appendChild(el('div', 'qt-kpi-label', label));
      const v = el('div', 'qt-kpi-val', String(val));
      v.appendChild(el('small', null, ' ' + unit));
      c.appendChild(v);
      cards.appendChild(c);
    });
    wrap.appendChild(cards);

    // 12 个月趋势（点某个月跳到该月统计）
    wrap.appendChild(el('h3', 'qt-h3', '12 个月趋势（点柱子查看该月统计）'));
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const ms = y + '-' + pad(m) + '-01', me = monthEnd(y, m);
      const mt = tasks.filter(t => t.start >= ms && t.start <= me);
      months.push({ m, total: mt.length, done: mt.filter(t => t.done).length });
    }
    const max = Math.max(1, ...months.map(x => x.total));
    const chart = el('div', 'qt-year-chart');
    months.forEach(x => {
      const col = el('div', 'qt-year-col');
      col.title = x.m + ' 月：' + x.total + ' 项，已完成 ' + x.done + ' 项（点击查看该月）';
      const bar = el('div', 'qt-year-bar');
      bar.style.height = (x.total ? Math.max(6, Math.round(x.total / max * 100)) : 2) + 'px';
      const fill = el('div', 'qt-year-done');
      fill.style.height = (x.total ? Math.round(x.done / x.total * 100) : 0) + '%';
      bar.appendChild(fill);
      col.appendChild(bar);
      col.appendChild(el('span', 'qt-year-num', String(x.total)));
      col.appendChild(el('span', 'qt-year-lbl', String(x.m) + '月'));
      col.addEventListener('click', () => {
        this.state.month = x.m;
        this.state.mode = 'stats';
        this.render();
      });
      chart.appendChild(col);
    });
    wrap.appendChild(chart);

    // 四象限汇总
    wrap.appendChild(el('h3', 'qt-h3', '按四象限汇总（全年）'));
    const grid = el('div', 'qt-sum-grid');
    quads.forEach(q => {
      const items = tasks.filter(t => t.quadrant === q.id);
      const d = items.filter(t => t.done).length;
      const r = items.length ? Math.round(d / items.length * 100) : 0;
      const pct = tasks.length ? Math.round(items.length / tasks.length * 100) : 0;
      const card = el('div', 'qt-sum qt-' + q.key);
      const h = el('div', 'qt-sum-head');
      h.appendChild(el('span', 'qt-quad-emoji', q.emoji));
      h.appendChild(el('strong', null, 'Q' + q.id + ' ' + qname(q)));
      h.appendChild(el('small', 'qt-sum-axis', qaxis(q)));
      card.appendChild(h);
      const nums = el('div', 'qt-sum-nums');
      nums.appendChild(el('span', null, '共 ' + items.length + ' 项'));
      nums.appendChild(el('span', null, '完成 ' + d));
      nums.appendChild(el('span', null, '完成率 ' + r + '%'));
      card.appendChild(nums);
      const track = el('div', 'qt-track');
      const fill = el('div', 'qt-fill'); fill.style.width = pct + '%';
      track.appendChild(fill);
      card.appendChild(track);
      card.appendChild(el('div', 'qt-sum-pct', '占全年 ' + pct + '%'));
      grid.appendChild(card);
    });
    wrap.appendChild(grid);

    // 月度 × 象限分布表
    wrap.appendChild(el('h3', 'qt-h3', '月度 × 象限分布'));
    const table = el('table', 'qt-table');
    const thead = el('thead');
    const tr = el('tr');
    ['月份'].concat(quads.map(q => 'Q' + q.id)).concat(['合计', '已完成', '完成率', '复盘'])
      .forEach(h => tr.appendChild(el('th', null, h)));
    thead.appendChild(tr); table.appendChild(thead);
    const tbody = el('tbody');
    months.forEach(x => {
      const row = el('tr');
      row.appendChild(el('td', null, x.m + ' 月'));
      quads.forEach(q => {
        const ms = y + '-' + pad(x.m) + '-01', me = monthEnd(y, x.m);
        const n = tasks.filter(t => t.quadrant === q.id && t.start >= ms && t.start <= me).length;
        row.appendChild(el('td', null, String(n)));
      });
      const rd = Object.keys(reviews).filter(d => {
        if (!d.startsWith(y + '-' + pad(x.m))) return false;
        const r = reviews[d];
        return r && (r.score || r.good || r.bad || r.next);
      }).length;
      const rr = x.total ? Math.round(x.done / x.total * 100) : 0;
      [x.total, x.done, rr + '%', rd + ' 天'].forEach(v => row.appendChild(el('td', null, String(v))));
      tbody.appendChild(row);
    });
    const total = el('tr', 'qt-total');
    total.appendChild(el('td', null, '合计'));
    quads.forEach(q => total.appendChild(el('td', null, String(tasks.filter(t => t.quadrant === q.id).length))));
    [tasks.length, done, rate + '%', reviewDays + ' 天'].forEach(v => total.appendChild(el('td', null, String(v))));
    tbody.appendChild(total);
    table.appendChild(tbody);
    wrap.appendChild(table);

    // 全年事项清单
    wrap.appendChild(el('h3', 'qt-h3', '全年事项（按象限分组）'));
    const groups = el('div', 'qt-groups');
    quads.forEach(q => {
      const items = tasks.filter(t => t.quadrant === q.id)
        .sort((a, b) => a.start.localeCompare(b.start) || a.createdAt - b.createdAt);
      const g = el('div', 'qt-group qt-' + q.key);
      g.appendChild(el('div', 'qt-group-head', q.emoji + ' Q' + q.id + ' ' + qname(q) + '　(' + items.length + ')'));
      if (!items.length) g.appendChild(el('div', 'qt-empty', '无'));
      items.forEach(t => {
        const r = el('div', 'qt-group-item' + (t.done ? ' is-done' : ''));
        const cb = el('input', 'qt-cb');
        cb.type = 'checkbox'; cb.checked = !!t.done;
        cb.addEventListener('click', ev => this.toggleDone(t, ev));
        r.appendChild(cb);
        r.appendChild(el('span', 'qt-gi-title', t.title));
        r.appendChild(el('span', 'qt-gi-date', t.start === t.end ? t.start : t.start + ' → ' + t.end));
        const edit = el('button', 'qt-edit', '✎');
        edit.type = 'button'; edit.title = '编辑';
        edit.addEventListener('click', () => this.openTaskModal(t));
        r.appendChild(edit);
        g.appendChild(r);
      });
      groups.appendChild(g);
    });
    wrap.appendChild(groups);
    return wrap;
  }

  /* ---- 当日详情（四象限 2x2 分布） ---- */
  buildDay() {
    const s = this.plugin.data.settings;
    const date = this.state.date;
    const wrap = el('div', 'qt-dayview');
    const list = this.tasksOn(date).sort((a, b) =>
      Number(a.done) - Number(b.done) || a.quadrant - b.quadrant || a.createdAt - b.createdAt);

    const banner = el('div', 'qt-banner');
    banner.appendChild(el('span', 'qt-banner-date', UI_LANG === 'en'
      ? date + ' ' + weekdayCn(date)
      : date + '　周' + weekdayCn(date)));
    const doneCount = list.filter(t => t.done).length;
    const spanCount = list.filter(t => t.end !== t.start).length;
    banner.appendChild(el('span', 'qt-banner-sum', UI_LANG === 'en'
      ? 'Total ' + list.length + ' · Done ' + doneCount + ' · Spanning ' + spanCount
      : '共 ' + list.length + ' 项 · 已完成 ' + doneCount + ' 项 · 跨天 ' + spanCount + ' 项'));
    const back = el('button', 'qt-btn qt-btn-sm', '← 返回月视图');
    back.type = 'button';
    back.addEventListener('click', () => this.setMode('month'));
    banner.appendChild(back);
    const note = el('button', 'qt-btn qt-btn-sm qt-daily-note', '📄 每日详情笔记');
    note.type = 'button';
    note.title = UI_LANG === 'en'
      ? 'Open ' + date + '.md in “' + s.dailyFolder + '”'
      : '在「' + s.dailyFolder + '」中打开 ' + date + '.md';
    note.addEventListener('click', () => this.plugin.openDailyNote(date));
    banner.appendChild(note);
    const mk = s.showHolidays === false ? '' : marksText(date);
    if (mk) banner.appendChild(el('span', 'qt-banner-fest', mk));
    const quoteEl = el('div', 'qt-banner-quote', '🌱 ' + this.plugin.quoteFor(date));
    banner.appendChild(quoteEl);
    this.plugin.ensureQuote(date).then(q => {
      if (quoteEl.isConnected) quoteEl.textContent = '🌱 ' + q;
    }).catch(() => {});
    wrap.appendChild(banner);

    // 轴标注
    // 未安排事项：只在“今天”的当日视图出现，可拖到任意象限
    if (date === today()) {
      const unscheduled = this.plugin.data.tasks.filter(t => !t.start || !t.end);
    const inbox = el('div', 'qt-inbox');
    const inboxHead = el('div', 'qt-inbox-head');
    inboxHead.appendChild(el('strong', null, tr('未安排事项', 'Unscheduled')));
    inboxHead.appendChild(el('span', 'qt-inbox-count', unscheduled.length + tr(' 项', '')));
    inboxHead.appendChild(el('span', 'qt-inbox-hint', tr('拖到四象限安排，拖回这里取消安排', 'Drag to a quadrant, or back here to unschedule')));
    const inboxAdd = el('button', 'qt-plus qt-plus-sm', '+');
    inboxAdd.type = 'button';
    inboxAdd.title = tr('新建未安排事项', 'New unscheduled task');
    inboxAdd.addEventListener('click', () => this.openTaskModal(null, { start: '', end: '', quadrant: 0, dayLock: this.state.date }));
    inboxHead.appendChild(inboxAdd);
    inbox.appendChild(inboxHead);
    const inboxBody = el('div', 'qt-inbox-body');
    if (!unscheduled.length) {
      inboxBody.appendChild(el('div', 'qt-empty', tr('没有未安排的事项', 'Nothing unscheduled')));
    }
    unscheduled.forEach(t => {
      const row = el('div', 'qt-task qt-inbox-task' + (t.done ? ' is-done' : ''));
      row.draggable = true;
      row.dataset.taskId = t.id;
      row.addEventListener('dragstart', (ev) => {
        this._dragTaskId = t.id;
        row.classList.add('qt-dragging');
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', t.id);
        }
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('qt-dragging');
        this._dragTaskId = '';
        this.containerEl.querySelectorAll('.qt-quad.qt-drop').forEach(c => c.classList.remove('qt-drop'));
      });
      const cb = el('input', 'qt-cb');
      cb.type = 'checkbox'; cb.checked = !!t.done;
      cb.addEventListener('click', ev => this.toggleDone(t, ev));
      row.appendChild(cb);
      const main = el('div', 'qt-task-main');
      main.appendChild(el('div', 'qt-task-title', (t.repeat ? '↻ ' : '') + t.title));
      const meta = el('div', 'qt-task-meta');
      meta.appendChild(el('span', 'qt-badge', tr('未安排', 'Unscheduled')));
      if (t.done && t.doneAt) meta.appendChild(el('span', 'qt-done-time', tr('完成 ', 'Done ') + formatClock(t.doneAt)));
      if (t.note) meta.appendChild(el('span', 'qt-task-note', t.note));
      main.appendChild(meta);
      row.appendChild(main);
      const edit = el('button', 'qt-edit', '✎');
      edit.type = 'button'; edit.title = tr('编辑', 'Edit');
      edit.addEventListener('click', () => this.openTaskModal(t));
      row.appendChild(edit);
      inboxBody.appendChild(row);
    });
    inbox.appendChild(inboxBody);
    inbox.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      inbox.classList.add('qt-drop');
    });
    inbox.addEventListener('dragleave', (ev) => {
      if (!inbox.contains(ev.relatedTarget)) inbox.classList.remove('qt-drop');
    });
    inbox.addEventListener('drop', (ev) => {
      ev.preventDefault();
      inbox.classList.remove('qt-drop');
      const taskId = (ev.dataTransfer && ev.dataTransfer.getData('text/plain')) || this._dragTaskId;
      const task = this.plugin.data.tasks.find(t => t.id === taskId);
      if (!task) return;
      task.quadrant = 0;
      task.start = '';
      task.end = '';
      this.plugin.persist();
    });
    wrap.appendChild(inbox);
    }

    const axisTop = el('div', 'qt-axis-top');
    axisTop.appendChild(el('span', null, '← 紧急　'));
    axisTop.appendChild(el('span', null, '　不紧急 →'));
    wrap.appendChild(axisTop);

    const grid = el('div', 'qt-quad-grid');
    [1, 2, 3, 4].forEach(id => {
      const q = this.plugin.quadById(id);
      const items = list.filter(t => t.quadrant === id);
      const card = el('div', 'qt-quad qt-' + q.key);
      card.dataset.dropLabel = tr('松开移到这里', 'Drop here');
      card.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        card.classList.add('qt-drop');
      });
      card.addEventListener('dragleave', (ev) => {
        if (!card.contains(ev.relatedTarget)) card.classList.remove('qt-drop');
      });
      card.addEventListener('drop', (ev) => {
        ev.preventDefault();
        card.classList.remove('qt-drop');
        const taskId = (ev.dataTransfer && ev.dataTransfer.getData('text/plain')) || this._dragTaskId;
        const task = this.plugin.data.tasks.find(t => t.id === taskId);
        if (!task) return;
        if (!task.start || !task.end) { task.start = date; task.end = date; }
        if (task.quadrant === id) return;
        task.quadrant = id;
        this.plugin.persist();
      });

      const hd = el('div', 'qt-quad-head');
      hd.appendChild(el('span', 'qt-quad-emoji', q.emoji));
      const tt = el('div', 'qt-quad-title');
      tt.appendChild(el('strong', null, 'Q' + q.id + ' · ' + qname(q)));
      tt.appendChild(el('small', null, qaxis(q)));
      hd.appendChild(tt);
      hd.appendChild(el('span', 'qt-quad-count', items.length + ' 项'));
      const plus = el('button', 'qt-plus qt-plus-lg', '+');
      plus.type = 'button'; plus.title = '在 ' + date + ' 新建 Q' + q.id + ' 事项';
      plus.addEventListener('click', () => this.openTaskModal(null, { start: date, end: date, quadrant: id, dayLock: date }));
      hd.appendChild(plus);
      card.appendChild(hd);

      const body = el('div', 'qt-quad-body');
      if (!items.length) body.appendChild(el('div', 'qt-empty', '暂无事项，点右上角 + 添加'));
      items.forEach(t => {
        const row = el('div', 'qt-task' + (t.done ? ' is-done' : ''));
        row.draggable = true;
        row.dataset.taskId = t.id;
        row.addEventListener('dragstart', (ev) => {
          this._dragTaskId = t.id;
          row.classList.add('qt-dragging');
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', t.id);
          }
        });
        row.addEventListener('dragend', () => {
          row.classList.remove('qt-dragging');
          this._dragTaskId = '';
          this.containerEl.querySelectorAll('.qt-quad.qt-drop').forEach(c => c.classList.remove('qt-drop'));
        });
        const cb = el('input', 'qt-cb');
        cb.type = 'checkbox'; cb.checked = !!t.done;
        cb.addEventListener('click', ev => this.toggleDone(t, ev));
        row.appendChild(cb);
        const main = el('div', 'qt-task-main');
        main.appendChild(el('div', 'qt-task-title', t.title));
        const meta = el('div', 'qt-task-meta');
        meta.appendChild(el('span', 'qt-badge', t.start === t.end ? '单日' : t.start + ' → ' + t.end));
        if (t.done && t.doneAt) meta.appendChild(el('span', 'qt-done-time', tr('完成 ', 'Done ') + formatClock(t.doneAt)));
        if (t.note) meta.appendChild(el('span', 'qt-task-note', t.note));
        main.appendChild(meta);
        row.appendChild(main);
        const edit = el('button', 'qt-edit', '✎');
        edit.type = 'button'; edit.title = '编辑';
        edit.addEventListener('click', () => this.openTaskModal(t));
        row.appendChild(edit);
        body.appendChild(row);
      });
      card.appendChild(body);
      grid.appendChild(card);
    });
    wrap.appendChild(grid);

    const axisLeft = el('div', 'qt-axis-left');
    axisLeft.textContent = '↑ 重要　　↓ 不重要';
    wrap.appendChild(axisLeft);

    // 当天复盘（跟着日期存，自动保存）
    wrap.appendChild(this.buildReview(date));
    return wrap;
  }

  /* ---- 月度统计（按四象限汇总全部事项） ---- */
  buildStats() {
    const s = this.plugin.data.settings;
    const tasks = this.tasksInMonth();
    const wrap = el('div', 'qt-stats');
    const done = tasks.filter(t => t.done).length;
    const rate = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    const spanning = tasks.filter(t => t.start !== t.end).length;

    const cap = el('div', 'qt-stats-cap',
      monthLabel(this.state.year, this.state.month) + ' · ' +
      (s.statsScope === 'overlap' ? '统计口径：与本月有交集（含跨月事项）' : '统计口径：仅开始日期落在本月'));
    wrap.appendChild(cap);

    // 总览卡
    const cards = el('div', 'qt-kpi');
    [['事项总数', tasks.length, '项'], ['已完成', done, '项'],
     ['完成率', rate, '%'], ['跨天事项', spanning, '项']].forEach(([label, val, unit]) => {
      const c = el('div', 'qt-kpi-card');
      c.appendChild(el('div', 'qt-kpi-label', label));
      const v = el('div', 'qt-kpi-val', String(val));
      v.appendChild(el('small', null, ' ' + unit));
      c.appendChild(v);
      cards.appendChild(c);
    });
    wrap.appendChild(cards);

    // 四象限汇总
    wrap.appendChild(el('h3', 'qt-h3', '按四象限汇总'));
    const grid = el('div', 'qt-sum-grid');
    this.plugin.data.settings.quads.forEach(q => {
      const items = tasks.filter(t => t.quadrant === q.id);
      const d = items.filter(t => t.done).length;
      const r = items.length ? Math.round(d / items.length * 100) : 0;
      const pct = tasks.length ? Math.round(items.length / tasks.length * 100) : 0;
      const card = el('div', 'qt-sum qt-' + q.key);
      const hd = el('div', 'qt-sum-head');
      hd.appendChild(el('span', 'qt-quad-emoji', q.emoji));
      hd.appendChild(el('strong', null, 'Q' + q.id + ' ' + qname(q)));
      hd.appendChild(el('small', 'qt-sum-axis', qaxis(q)));
      card.appendChild(hd);
      const nums = el('div', 'qt-sum-nums');
      nums.appendChild(el('span', null, '共 ' + items.length + ' 项'));
      nums.appendChild(el('span', null, '完成 ' + d));
      nums.appendChild(el('span', null, '完成率 ' + r + '%'));
      card.appendChild(nums);
      const track = el('div', 'qt-track');
      const fill = el('div', 'qt-fill'); fill.style.width = pct + '%';
      track.appendChild(fill);
      card.appendChild(track);
      card.appendChild(el('div', 'qt-sum-pct', '占本月 ' + pct + '%'));
      grid.appendChild(card);
    });
    wrap.appendChild(grid);

    // 汇总表
    wrap.appendChild(el('h3', 'qt-h3', '汇总明细'));
    const table = el('table', 'qt-table');
    const thead = el('thead');
    const tr = el('tr');
    ['象限', '总数', '已完成', '未完成', '完成率', '占比'].forEach(h => tr.appendChild(el('th', null, h)));
    thead.appendChild(tr); table.appendChild(thead);
    const tbody = el('tbody');
    this.plugin.data.settings.quads.forEach(q => {
      const items = tasks.filter(t => t.quadrant === q.id);
      const d = items.filter(t => t.done).length;
      const r = items.length ? Math.round(d / items.length * 100) : 0;
      const pct = tasks.length ? Math.round(items.length / tasks.length * 100) : 0;
      const row = el('tr', 'qt-' + q.key);
      row.appendChild(el('td', null, q.emoji + ' Q' + q.id + ' ' + qname(q)));
      [items.length, d, items.length - d, r + '%', pct + '%'].forEach(v => row.appendChild(el('td', null, String(v))));
      tbody.appendChild(row);
    });
    const total = el('tr', 'qt-total');
    total.appendChild(el('td', null, '合计'));
    [tasks.length, done, tasks.length - done, rate + '%', '100%'].forEach(v => total.appendChild(el('td', null, String(v))));
    tbody.appendChild(total);
    table.appendChild(tbody);
    wrap.appendChild(table);

    // 全部事项清单（按象限分组）
    wrap.appendChild(el('h3', 'qt-h3', '当月全部事项（按象限分组）'));
    const groups = el('div', 'qt-groups');
    this.plugin.data.settings.quads.forEach(q => {
      const items = tasks.filter(t => t.quadrant === q.id)
        .sort((a, b) => a.start.localeCompare(b.start) || a.createdAt - b.createdAt);
      const g = el('div', 'qt-group qt-' + q.key);
      g.appendChild(el('div', 'qt-group-head', q.emoji + ' Q' + q.id + ' ' + qname(q) + '　(' + items.length + ')'));
      if (!items.length) g.appendChild(el('div', 'qt-empty', '无'));
      items.forEach(t => {
        const r = el('div', 'qt-group-item' + (t.done ? ' is-done' : ''));
        const cb = el('input', 'qt-cb');
        cb.type = 'checkbox'; cb.checked = !!t.done;
        cb.addEventListener('click', ev => this.toggleDone(t, ev));
        r.appendChild(cb);
        r.appendChild(el('span', 'qt-gi-title', t.title));
        r.appendChild(el('span', 'qt-gi-date', t.start === t.end ? t.start : t.start + ' → ' + t.end));
        const edit = el('button', 'qt-edit', '✎');
        edit.type = 'button'; edit.title = '编辑';
        edit.addEventListener('click', () => this.openTaskModal(t));
        r.appendChild(edit);
        g.appendChild(r);
      });
      groups.appendChild(g);
    });
    wrap.appendChild(groups);
    return wrap;
  }
}

/* ---------------- 设置界面 ---------------- */

// 路径输入提示：用原生 datalist，点击选项一定能写回输入框
function attachPathDatalist(app, inputEl, opts) {
  if (!inputEl) return;
  const mode = (opts && opts.mode) || 'folder';
  const rootGetter = (opts && opts.root) || (() => '');
  const doc = inputEl.ownerDocument || document;
  const id = 'qt-path-' + Math.random().toString(36).slice(2, 9);
  let list = doc.getElementById(id);
  if (!list) {
    list = doc.createElement('datalist');
    list.id = id;
    (doc.body || doc.documentElement).appendChild(list);
  }
  inputEl.setAttribute('list', id);
  const fill = () => {
    const raw = String(inputEl.value || '').replace(/\\/g, '/');
    const rel = mode === 'relative';
    const base = rel ? cleanVaultFolder(rootGetter()) : '';
    const q = rel ? relativeToRoot(raw, base) : raw.replace(/^\/+/, '');
    const slash = q.lastIndexOf('/');
    const parentRel = slash >= 0 ? q.slice(0, slash).replace(/\/+$/, '') : '';
    const prefix = slash >= 0 ? q.slice(slash + 1) : q;
    let parent = null;
    if (rel) {
      parent = base ? app.vault.getAbstractFileByPath(base + (parentRel ? '/' + parentRel : '')) : app.vault.getRoot();
    } else {
      parent = parentRel ? app.vault.getAbstractFileByPath(parentRel) : app.vault.getRoot();
    }
    const out = [];
    if (parent && Array.isArray(parent.children)) {
      parent.children.filter(c => c instanceof TFolder).forEach(c => {
        if (prefix && !c.name.toLowerCase().startsWith(prefix.toLowerCase())) return;
        out.push(rel ? (parentRel ? parentRel + '/' : '') + c.name : c.path);
      });
    }
    list.innerHTML = '';
    out.slice(0, 50).forEach(p => {
      const option = doc.createElement('option');
      option.value = p;
      list.appendChild(option);
    });
  };
  fill();
  inputEl.addEventListener('focus', fill);
  inputEl.addEventListener('input', fill);
  return list;
}

class QTSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const c = this.containerEl;
    c.innerHTML = '';
    c.classList.add('qt-settings');
    const s = this.plugin.data.settings;
    UI_LANG = resolveLang(s.uiLang);      // 每次打开设置页都重新跟随系统
    const saveSoon = debounce(() => this.plugin.persist(), 350);

    c.appendChild(el('h2', null, PLUGIN_NAME + (UI_LANG === 'en' ? ' · Settings' : ' · 设置')));
    c.appendChild(el('p', 'qt-set-desc', '设置与任务一起保存在本插件的 data.json 中，会随 Obsidian 库同步。修改后所有已打开的月历 / 当日详情 / 月度统计视图会立即联动刷新。'));

    c.appendChild(el('h3', 'qt-h3', '常规'));

    new Setting(c)
      .setName('界面语言')
      .setDesc('默认跟随 Obsidian 的系统语言；也可手动锁定为中文或英文')
      .addDropdown(dd => dd
        .addOption('auto', '自动（跟随 Obsidian）')
        .addOption('zh', '中文')
        .addOption('en', 'English')
        .setValue(s.uiLang || 'auto')
        .onChange(v => {
          s.uiLang = v;
          UI_LANG = resolveLang(v);
          this.plugin.persist();
          this.display();
        }));

    new Setting(c)
      .setName('每周起始日')
      .setDesc('月视图第一列是周一还是周日')
      .addDropdown(dd => dd
        .addOption('1', '周一').addOption('0', '周日')
        .setValue(String(s.weekStart))
        .onChange(v => { s.weekStart = Number(v); this.plugin.persist(); }));

    new Setting(c)
      .setName('打开插件时的默认视图')
      .addDropdown(dd => dd
        .addOption('month', '月视图').addOption('day', '当日详情')
        .addOption('stats', '月度统计').addOption('year', '年度统计')
        .setValue(s.defaultView)
        .onChange(v => { s.defaultView = v; this.plugin.persist(); }));

    new Setting(c)
      .setName('新建事项的默认象限')
      .addDropdown(dd => {
        s.quads.forEach(q => dd.addOption(String(q.id), 'Q' + q.id + ' ' + qname(q)));
        dd.setValue(String(s.defaultQuadrant));
        dd.onChange(v => { s.defaultQuadrant = Number(v); this.plugin.persist(); });
      });

    c.appendChild(el('h3', 'qt-h3', '显示'));

    new Setting(c)
      .setName('显示已完成的事项')
      .setDesc('关闭后，月历与当日详情中隐藏已勾选项（月度统计始终按全部事项计算）')
      .addToggle(t => t.setValue(s.showCompleted)
        .onChange(v => { s.showCompleted = v; this.plugin.persist(); }));

    new Setting(c)
      .setName('在月历上显示节假日与节气')
      .setDesc('显示中国法定节假日（含调休上班）与二十四节气')
      .addToggle(t => t.setValue(s.showHolidays !== false)
        .onChange(v => { s.showHolidays = v; this.plugin.persist(); }));

    new Setting(c)
      .setName('月历每格最多显示')
      .setDesc('超出的单日事项折叠为「+ 还有 N 项」，点击可进入当日详情')
      .addSlider(sl => sl.setLimits(1, 8, 1).setValue(s.maxPerCell)
        .setDynamicTooltip()
        .onChange(v => { s.maxPerCell = v; saveSoon(); }));

    c.appendChild(el('h3', 'qt-h3', '每日详情笔记'));
    c.appendChild(el('p', 'qt-set-desc', '每天一个 Markdown 笔记，按四象限列出当天事项并附当日复盘。可写相对库根目录的路径；只更新笔记中由插件托管的区块，你手写的内容不会被覆盖。'));

    new Setting(c)
      .setName('存放文件夹')
      .setDesc('相对 Obsidian 库根目录，支持多级目录；留空则放在库根目录')
      .addText(tx => {
        tx.setPlaceholder(tr('四象限计划/每日详情', 'Folder path'))
          .setValue(s.dailyFolder)
          .onChange(v => { s.dailyFolder = cleanVaultFolder(v); saveSoon(); });
        attachPathDatalist(this.app, tx.inputEl, { mode: 'folder' });
      });

    new Setting(c)
      .setName('自动同步到笔记')
      .setDesc('打开或刷新当日详情时自动写入 / 更新该日笔记；关闭后只能通过「📄 每日详情笔记」按钮手动生成')
      .addToggle(tg => tg.setValue(s.autoSyncDaily !== false)
        .onChange(v => { s.autoSyncDaily = v; this.plugin.persist(); }));

    new Setting(c)
      .setName('笔记修改同步回日历')
      .setDesc('在每日笔记里勾选、改名或新增任务后，自动更新插件数据和日历')
      .addToggle(tg => tg.setValue(s.autoSyncFromNotes !== false)
        .onChange(v => { s.autoSyncFromNotes = v; this.plugin.persist(); }));

    new Setting(c)
      .setName('批量补建已有日期')
      .setDesc('为所有已有事项和复盘记录的日期各生成一个笔记文件')
      .addButton(btn => btn
        .setButtonText('立即生成')
        .onClick(() => { this.plugin.syncAllDailyNotes(); }));

    c.appendChild(el('h3', 'qt-h3', '本地数据'));
    c.appendChild(el('p', 'qt-set-desc', '任务、复盘与设置保存在 Vault 内的 JSON 文件里，不在插件目录中。把插件发布/重装到别的库后，只要把这个文件放进库里，打开插件就会自动读回数据。'));

    const syncDataFile = () => {
      const root = cleanVaultFolder(s.dataRoot);
      const sub = cleanVaultFolder(s.dataSubPath);
      s.dataFile = cleanVaultFile(root + (sub ? '/' + sub : '') + '/quadrant-todo.json', 'json');
    };

    new Setting(c)
      .setName('数据根路径')
      .setDesc('Vault 内的数据根目录，默认「四象限计划」；输入时会提示已有文件夹')
      .addText(tx => {
        tx.setPlaceholder(tr('四象限计划', 'Folder path'))
          .setValue(s.dataRoot || '')
          .onChange(v => {
            s.dataRoot = cleanVaultFolder(v);
            s.dataSubPath = relativeToRoot(s.dataSubPath, s.dataRoot);
            syncDataFile();
            this.plugin.saveData(this.data).catch(() => {});
          });
        attachPathDatalist(this.app, tx.inputEl, { mode: 'folder' });
      });

    new Setting(c)
      .setName('数据子路径')
      .setDesc('相对根路径的子目录（例如「数据」，不是绝对路径）；最终文件为 <根>/<子>/quadrant-todo.json')
      .addText(tx => {
        tx.setPlaceholder(tr('数据', 'Subfolder name'))
          .setValue(s.dataSubPath || '')
          .onChange(v => {
            const next = relativeToRoot(v, s.dataRoot);
            s.dataSubPath = next;
            if (next !== v) tx.setValue(next);
            syncDataFile();
            this.plugin.saveData(this.data).catch(() => {});
          });
        attachPathDatalist(this.app, tx.inputEl, { mode: 'relative', root: () => s.dataRoot });
      });

    c.appendChild(el('p', 'qt-set-desc qt-no-i18n', tr('当前数据文件：', 'Current data file: ') + this.plugin.dataPath()));

    new Setting(c)
      .setName('重新载入 / 立即导出')
      .setDesc('文件存在时以文件为准重新读取；不存在时把当前数据写进去')
      .addButton(b => b.setButtonText('重新载入').onClick(async () => {
        await this.plugin.reloadVaultData();
        this.display();
      }))
      .addButton(b => b.setButtonText('导出到文件').onClick(() => {
        this.plugin.writeVaultData();
        new Notice(PLUGIN_NAME + ': 已导出到 ' + this.plugin.dataPath());
      }));

    new Setting(c)
      .setName('从每日详情笔记导入')
      .setDesc('扫描存放文件夹里的 YYYY-MM-DD.md，把托管区块中的任务反向导入（按日期+标题去重）')
      .addButton(b => b.setButtonText('扫描并导入').onClick(() => {
        this.plugin.importFromDailyNotes();
      }));

    c.appendChild(el('h3', 'qt-h3', '统计'));

    new Setting(c)
      .setName('月度统计口径')
      .setDesc('「与本月有交集」会把跨月事项也算进本月；「仅开始于本月」只统计开始日期落在本月的事项')
      .addDropdown(dd => dd
        .addOption('overlap', '与本月有交集（含跨月）')
        .addOption('startInMonth', '仅开始于本月')
        .setValue(s.statsScope)
        .onChange(v => { s.statsScope = v; this.plugin.persist(); }));

    c.appendChild(el('h3', 'qt-h3', '四象限名称与配色'));
    c.appendChild(el('p', 'qt-set-desc', '默认与日记模板一致（红 / 绿 / 黄 / 蓝）。改名或改色后，月历横条、当日卡片、月度统计里的标签同步变化。'));

    s.quads.forEach((q, i) => {
      const st = new Setting(c)
        .setName('Q' + q.id + ' · ' + qaxis(q))
        .setDesc(tr('象限 ', 'Quadrant ') + q.id + tr(' 的显示名称与颜色', ' name and color'));

      const name = el('input', 'qt-set-input');
      name.type = 'text'; name.value = qname(q); name.placeholder = tr('名称', 'Name');
      name.addEventListener('input', () => {
        const v = name.value.trim();
        const canonical = UI_LANG === 'en'
          ? (Object.keys(QUAD_EN).find(k => QUAD_EN[k] === v) || v)
          : v;
        q.name = canonical || ('Q' + q.id);
        saveSoon();
      });
      st.controlEl.appendChild(name);

      const color = el('input', 'qt-set-color');
      color.type = 'color'; color.value = q.color; color.title = tr('选择颜色', 'Choose color');
      color.addEventListener('input', () => { q.color = color.value; saveSoon(); });
      st.controlEl.appendChild(color);
    });

    c.appendChild(el('h3', 'qt-h3', '数据'));

    new Setting(c)
      .setName('导出任务数据')
      .setDesc('把当前全部任务以 JSON 写入库内备份文件，便于备份')
      .addButton(b => b.setButtonText('导出备份').onClick(() => {
        this.plugin.exportTasksBackup();
      }));

    new Setting(c)
      .setName('清空所有事项')
      .setDesc('不可撤销。建议先用上方「导出备份」备份。')
      .addButton(b => b.setButtonText('清空全部').setWarning().onClick(async () => {
        const ok = await qtConfirm(t('确定清空全部 ') + this.plugin.data.tasks.length + t(' 条事项？此操作不可撤销。'), {
          danger: true, title: t('清空所有事项'), confirmText: t('清空全部'),
        });
        if (!ok) return;
        this.plugin.data.tasks = [];
        this.plugin.persist();
        this.display();
        new Notice(t('已清空所有事项'));
      }));

    c.appendChild(el('h3', 'qt-h3', tr('反馈与支持', 'Feedback & support')));
    c.appendChild(el('p', 'qt-set-desc', tr(
      '问题与功能建议请走 GitHub Issues；使用经验、工作流讨论请到 Obsidian 论坛。插件不收集任何遥测、使用统计或个人数据。',
      'Please use GitHub Issues for bugs and feature requests, and the Obsidian forum for workflows and general discussion. This plugin collects no telemetry, usage analytics or personal data.'
    )));
    new Setting(c)
      .setName(tr('报告问题 / 功能建议', 'Report a bug / request a feature'))
      .setDesc(tr('打开 GitHub Issues，选择对应模板填写。', 'Opens GitHub Issues with the matching template.'))
      .addButton(b => b.setButtonText(tr('打开 Issues', 'Open Issues')).onClick(() => window.open('https://github.com/JiuYang-cell/quadrant-todo/issues/new/choose')));
    new Setting(c)
      .setName(tr('参与讨论', 'Join the discussion'))
      .setDesc(tr('GitHub Discussions 用于方案讨论；Obsidian 论坛用于使用经验交流。', 'GitHub Discussions for design talk; the Obsidian forum for usage and workflows.'))
      .addButton(b => b.setButtonText('GitHub Discussions').onClick(() => window.open('https://github.com/JiuYang-cell/quadrant-todo/discussions')))
      .addButton(b => b.setButtonText(tr('Obsidian 论坛', 'Obsidian Forum')).onClick(() => window.open('https://forum.obsidian.md/search?q=Quadrant%20TodoList')));

    localize(c);
  }
}

function qtCloseDatePops() { document.querySelectorAll('.qt-datepop').forEach(p => p.remove()); }

function qtDateField(initial, firstDay, opts) {
  const minDate = (opts && opts.min) || '';
  const maxDate = (opts && opts.max) || '';
  const fixedDate = (opts && opts.fixed) || '';
  const wrap = el('div', 'qt-datefield');
  const input = el('input', 'qt-input qt-datefield-input');
  input.type = 'text';
  input.placeholder = 'YYYY-MM-DD';
  input.value = initial || '';
  input.setAttribute('autocomplete', 'off');
  const btn = el('button', 'qt-datefield-btn', '📅');
  btn.type = 'button';
  btn.title = tr('选择日期', 'Pick a date');
  if (fixedDate) {
    input.value = fixedDate;
    input.readOnly = true;
    input.classList.add('is-fixed');
    btn.disabled = true;
    btn.classList.add('is-disabled');
  }
  wrap.appendChild(input);
  wrap.appendChild(btn);

  const pad = n => String(n).padStart(2, '0');
  const toIso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
    return d;
  };
  let pop = null, cursor = new Date(), selected = null;
  const outside = ev => {
    if (!pop) return;
    if (pop.contains(ev.target) || ev.target === input || btn.contains(ev.target)) return;
    close();
  };
  const close = () => {
    if (pop) { pop.remove(); pop = null; }
    document.removeEventListener('mousedown', outside, true);
  };
  const locale = UI_LANG === 'en' ? 'en-US' : 'zh-CN';
  const render = () => {
    if (!pop) return;
    pop.innerHTML = '';
    const head = el('div', 'qt-datepop-head');
    const prev = el('button', 'qt-datepop-nav', '‹'); prev.type = 'button';
    const next = el('button', 'qt-datepop-nav', '›'); next.type = 'button';
    const label = el('strong', 'qt-datepop-title', new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(cursor));
    prev.addEventListener('click', () => { cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1); render(); });
    next.addEventListener('click', () => { cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1); render(); });
    head.appendChild(prev); head.appendChild(label); head.appendChild(next);
    pop.appendChild(head);

    const grid = el('div', 'qt-datepop-grid');
    const base = Number.isFinite(Number(firstDay)) ? Number(firstDay) : 1;
    const wd = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(2024, 0, 7 + ((base + i) % 7)); // 2024-01-07 is Sunday
      wd.push(new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d));
    }
    wd.forEach(x => grid.appendChild(el('span', 'qt-datepop-wd', x)));

    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const offset = (first.getDay() - base + 7) % 7;
    for (let i = 0; i < offset; i++) grid.appendChild(el('span', 'qt-datepop-blank'));
    const days = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
    const todayIso = today();
    for (let d = 1; d <= days; d++) {
      const iso = toIso(new Date(cursor.getFullYear(), cursor.getMonth(), d));
      if ((minDate && iso < minDate) || (maxDate && iso > maxDate)) {
        const bd = el('button', 'qt-datepop-day is-disabled', String(d));
        bd.type = 'button'; bd.disabled = true;
        grid.appendChild(bd);
        continue;
      }
      const b = el('button', 'qt-datepop-day', String(d)); b.type = 'button';
      if (iso === todayIso) b.classList.add('is-today');
      if (iso === selected) b.classList.add('is-selected');
      b.addEventListener('click', () => {
        input.value = iso;
        input.classList.remove('is-invalid');
        input.dispatchEvent(new Event('change', { bubbles: true }));
        close();
      });
      grid.appendChild(b);
    }
    pop.appendChild(grid);

    const foot = el('div', 'qt-datepop-foot');
    const tBtn = el('button', 'qt-datepop-link', tr('今天', 'Today')); tBtn.type = 'button';
    const cBtn = el('button', 'qt-datepop-link', tr('清除', 'Clear')); cBtn.type = 'button';
    tBtn.addEventListener('click', () => { input.value = todayIso; input.classList.remove('is-invalid'); input.dispatchEvent(new Event('change', { bubbles: true })); close(); });
    cBtn.addEventListener('click', () => { input.value = ''; input.classList.remove('is-invalid'); input.dispatchEvent(new Event('change', { bubbles: true })); close(); });
    foot.appendChild(tBtn); foot.appendChild(cBtn);
    pop.appendChild(foot);
  };
  const open = () => {
    if (pop) { close(); return; }
    qtCloseDatePops();
    selected = input.value.trim();
    cursor = parse(selected) || new Date();
    pop = el('div', 'qt-datepop');
    document.body.appendChild(pop);
    const r = input.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 276)) + 'px';
    pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - 330)) + 'px';
    render();
    document.addEventListener('mousedown', outside, true);
  };
  btn.addEventListener('click', open);
  input.addEventListener('change', () => {
    const v = input.value.trim();
    if (!v) { input.classList.remove('is-invalid'); return; }
    const d = parse(v);
    if (!d || (minDate && v < minDate) || (maxDate && v > maxDate)) { input.classList.add('is-invalid'); return; }
    input.value = toIso(d); input.classList.remove('is-invalid');
  });
  input.addEventListener('blur', () => setTimeout(() => {
    const v = input.value.trim();
    if (v && !parse(v)) { input.classList.add('is-invalid'); input.value = ''; }
  }, 160));
  return { wrap, input };
}

function qtConfirm(message, opts) {
  opts = opts || {};
  return new Promise(resolve => {
    const overlay = el('div', 'qt-confirm-overlay');
    const box = el('div', 'qt-confirm');
    box.appendChild(el('div', 'qt-confirm-title', opts.title || tr('请确认', 'Please confirm')));
    box.appendChild(el('div', 'qt-confirm-msg', message));
    const actions = el('div', 'qt-confirm-actions');
    const cancel = el('button', 'qt-btn', opts.cancelText || tr('取消', 'Cancel'));
    cancel.type = 'button';
    const ok = el('button', 'qt-btn ' + (opts.danger ? 'qt-btn-danger' : 'qt-btn-primary'), opts.confirmText || tr('确定', 'Confirm'));
    ok.type = 'button';
    const close = v => {
      overlay.remove();
      document.removeEventListener('keydown', key, true);
      resolve(v);
    };
    const key = ev => { if (ev.key === 'Escape') { ev.preventDefault(); close(false); } };
    cancel.addEventListener('click', () => close(false));
    ok.addEventListener('click', () => close(true));
    overlay.addEventListener('mousedown', ev => { if (ev.target === overlay) close(false); });
    actions.appendChild(cancel);
    actions.appendChild(ok);
    box.appendChild(actions);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    setTimeout(() => { try { ok.focus(); } catch (e) {} }, 30);
  });
}

function qtConfirmChoice(message, choices, opts) {
  opts = opts || {};
  return new Promise(resolve => {
    const overlay = el('div', 'qt-confirm-overlay');
    const box = el('div', 'qt-confirm');
    box.appendChild(el('div', 'qt-confirm-title', opts.title || tr('请选择', 'Choose')));
    box.appendChild(el('div', 'qt-confirm-msg', message));
    const actions = el('div', 'qt-confirm-actions');
    const close = v => { overlay.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = ev => { if (ev.key === 'Escape') { ev.preventDefault(); close(null); } };
    (choices || []).forEach(c => {
      const b = el('button', 'qt-btn ' + (c.danger ? 'qt-btn-danger' : ''), c.label);
      b.type = 'button';
      b.addEventListener('click', () => close(c.value));
      actions.appendChild(b);
    });
    const cancel = el('button', 'qt-btn', opts.cancelText || tr('取消', 'Cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', () => close(null));
    actions.appendChild(cancel);
    box.appendChild(actions);
    overlay.appendChild(box);
    overlay.addEventListener('mousedown', ev => { if (ev.target === overlay) close(null); });
    document.body.appendChild(overlay);
    document.addEventListener('keydown', key, true);
  });
}

/* nosourcemap */