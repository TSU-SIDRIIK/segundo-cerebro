'use strict';
/* Segundo Cerebro — app sin dependencias. Datos en localStorage. */

const KEY = 'sc.v1';
const AREAS = {
  trabajo: { label: 'Trabajo / Estudio', cls: 'a1' },
  casa: { label: 'Casa y finanzas', cls: 'a2' },
  salud: { label: 'Salud y personal', cls: 'a3' },
  none: { label: 'Sin área', cls: '' }
};
const DAY = 864e5;

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const now = () => Date.now();
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); };
const dayKey = (t) => new Date(t).toDateString();
const hm = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const toInput = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const fromInput = (v) => { if (!v) return null; const t = new Date(v).getTime(); return Number.isNaN(t) ? null : t; };
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function fmtWhen(due) {
  if (!due) return '';
  const diff = Math.round((startOfDay(due) - startOfDay(now())) / DAY);
  const long = new Date(due).toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
  if (due < now()) return 'Vencida · ' + (diff === 0 ? hm(due) : long + ' ' + hm(due));
  if (diff === 0) return hm(due);
  if (diff === 1) return 'Mañana ' + hm(due);
  return long + ' ' + hm(due);
}

/* ---------- datos ---------- */
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const str = (x, max) => (typeof x === 'string' ? x.slice(0, max) : '');
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
/* Deja solo datos válidos: descarta elementos mal formados en vez de romper la app */
function sanitize(d) {
  if (!isObj(d) || !Array.isArray(d.tasks) || !Array.isArray(d.inbox) || !Array.isArray(d.notes)) return null;
  const tasks = d.tasks.filter((t) => isObj(t) && str(t.title, 1).length && t.id != null).map((t) => ({
    id: String(t.id), title: str(t.title, 300), area: AREAS[t.area] ? t.area : 'none', urgent: !!t.urgent, done: !!t.done,
    later: !!t.later, laterDay: str(t.laterDay, 40), remind: !!t.remind && num(t.due) !== null, due: num(t.due),
    notified: !!t.notified, ack: !!t.ack, createdAt: num(t.createdAt) || now()
  }));
  const inbox = d.inbox.filter((i) => isObj(i) && str(i.text, 1).length && i.id != null).map((i) => ({ id: String(i.id), text: str(i.text, 300), createdAt: num(i.createdAt) || now() }));
  const notes = d.notes.filter((n) => isObj(n) && str(n.text, 1).length && n.id != null).map((n) => ({ id: String(n.id), tag: str(n.tag, 30) || 'Nota', text: str(n.text, 2000), createdAt: num(n.createdAt) || now() }));
  return { ver: 1, tasks, inbox, notes };
}
let db = load();
function load() {
  try { const d = sanitize(JSON.parse(localStorage.getItem(KEY))); if (d) return d; } catch (e) { /* datos corruptos: se empieza vacío */ }
  return { ver: 1, tasks: [], inbox: [], notes: [] };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('No se pudo guardar: almacenamiento lleno o bloqueado.'); }
}
const getTask = (id) => db.tasks.find((t) => t.id === id);

/* Hace un cambio con opción de deshacer */
function act(label, fn) {
  const snap = JSON.stringify(db);
  fn();
  save(); render();
  toast(label, () => { db = JSON.parse(snap); save(); render(); });
}

/* ---------- estado de la interfaz ---------- */
let view = 'hoy';
let dragging = false;
let lastMinute = Math.floor(now() / 60000);

/* ---------- avisos / recordatorios ---------- */
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canNotify = () => 'Notification' in window;
const perm = () => (canNotify() ? Notification.permission : 'unsupported');

async function askPermission() {
  if (!canNotify()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try { return await Notification.requestPermission(); } catch (e) { return Notification.permission; }
}

let audioCtx = null;
function unlockAudio() {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) { /* sin audio */ }
}
function beep() {
  try {
    if (!audioCtx) return;
    [0, 0.28].forEach((d) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      const t = audioCtx.currentTime + d;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.start(t); o.stop(t + 0.24);
    });
  } catch (e) { /* ignorar */ }
}

async function showSystemNotification(title, body, tag) {
  if (perm() !== 'granted') return false;
  const opts = { body, tag, icon: 'icon-192.png', badge: 'icon-192.png', requireInteraction: true, vibrate: [200, 100, 200] };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) { await reg.showNotification(title, opts); return true; }
    new Notification(title, opts); return true;
  } catch (e) {
    try { new Notification(title, opts); return true; } catch (e2) { return false; }
  }
}

function fire(task) {
  beep();
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  showSystemNotification('Recordatorio: ' + task.title, 'Programado para las ' + hm(task.due), 'task-' + task.id);
}

/* Revisa recordatorios vencidos. Se ejecuta cada 15 s, al volver a la app y al abrirla. */
function tick(force) {
  const t = now();
  let changed = false;
  for (const k of db.tasks) {
    if (k.remind && k.due && !k.done && !k.notified && k.due <= t) { k.notified = true; changed = true; fire(k); }
    if (k.later && k.laterDay !== dayKey(t)) { k.later = false; changed = true; } /* lo pospuesto vuelve a "Hoy" al día siguiente */
  }
  if (changed) save();
  const minute = Math.floor(t / 60000);
  if ((changed || force || minute !== lastMinute) && !dragging && !document.querySelector('dialog[open]')) { lastMinute = minute; render(); }
}

/* Calendario del celular (avisa aunque la app esté cerrada) */
function icsEscape(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsDate(t) { return new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
function downloadICS(task) {
  if (!task.due) return false;
  const L = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Segundo Cerebro//ES', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', 'UID:' + task.id + '@segundo-cerebro', 'DTSTAMP:' + icsDate(now()),
    'DTSTART:' + icsDate(task.due), 'DTEND:' + icsDate(task.due + 30 * 60000),
    'SUMMARY:' + icsEscape(task.title),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(task.title), 'TRIGGER:PT0S', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(task.title), 'TRIGGER:-PT10M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'
  ];
  const blob = new Blob([L.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'recordatorio.ics';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

/* ---------- toast ---------- */
let toastTimer = null;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = '<span>' + esc(msg) + '</span>' + (undo ? '<button type="button">Deshacer</button>' : '');
  const host = document.querySelector('dialog[open]') || document.body;
  if (el.parentNode !== host) host.appendChild(el);
  el.hidden = false;
  const b = el.querySelector('button');
  if (b) b.onclick = () => { undo(); el.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 6000 : 3500);
}

/* ---------- vistas ---------- */
const cmp = (a, b) =>
  (a.done - b.done) ||
  ((a.due || Infinity) - (b.due || Infinity)) ||
  ((b.urgent ? 1 : 0) - (a.urgent ? 1 : 0)) ||
  (a.createdAt - b.createdAt);

function taskRow(t, mode) {
  const late = t.due && t.due < now() && !t.done;
  const soon = t.due && !late && t.due - now() < 3600e3 && !t.done;
  const pill = t.due ? '<span class="pill ' + (late ? 'late' : soon ? 'soon' : '') + '">' + (t.remind ? '' : '') + esc(fmtWhen(t.due)) + '</span>'
    : (t.urgent && !t.done ? '<span class="pill urgent">Urgente</span>' : '');
  const left = mode === 'later' ? 'Traer a hoy' : (t.done ? 'Reabrir' : '✓ Hecha');
  const right = (mode === 'later' || t.done) ? '' : 'Mañana →';
  const area = AREAS[t.area] || AREAS.none;
  return '<div class="swipe" data-id="' + t.id + '" data-mode="' + mode + '">' +
    '<div class="under"><span class="l">' + left + '</span><span class="r">' + right + '</span></div>' +
    '<div class="row' + (t.done ? ' done' : '') + '" role="button" tabindex="0" aria-label="' + esc(t.title) + '. Toca para editar.">' +
    '<span class="dot ' + area.cls + '"></span>' +
    '<div class="txt"><div class="t">' + esc(t.title) + '</div><div class="s">' + esc(area.label) + '</div></div>' + pill + '</div></div>';
}

function renderHoy() {
  const t = now(), eod = endOfToday();
  const live = db.tasks.filter((k) => !k.later);
  const today = live.filter((k) => !k.due || k.due <= eod).sort(cmp);
  const upcoming = live.filter((k) => k.due && k.due > eod).sort((a, b) => a.due - b.due);
  const later = db.tasks.filter((k) => k.later).sort(cmp);
  const missed = db.tasks.filter((k) => k.remind && k.due && k.due <= t && !k.done && !k.ack);
  let h = '';

  if (missed.length) {
    h += '<section class="card alert" aria-label="Recordatorios pendientes"><div class="card-h"><h2>Recordatorios pendientes</h2><span>' + missed.length + '</span></div>' +
      missed.sort((a, b) => a.due - b.due).map((k) =>
        '<div class="alert-item"><div class="txt">' + esc(k.title) + '<span class="when">' + esc(fmtWhen(k.due)) + '</span></div>' +
        '<button class="btn primary sm" data-act="mdone" data-id="' + k.id + '">Hecha</button>' +
        '<button class="btn ghost sm" data-act="snooze" data-id="' + k.id + '">+10 min</button>' +
        '<button class="btn ghost sm" data-act="ack" data-id="' + k.id + '">Entendido</button></div>').join('') + '</section>';
  }

  const needsPerm = perm() === 'default' || perm() === 'denied';
  const anyReminder = db.tasks.some((k) => k.remind && !k.done);
  if (needsPerm && anyReminder) {
    h += '<section class="card warn"><div class="card-h"><h2>Activa los avisos</h2></div><p class="muted">' +
      (perm() === 'denied' ? 'Las notificaciones están bloqueadas. Actívalas en los ajustes del navegador para este sitio.' :
        (isIOS && !isStandalone() ? 'En iPhone, primero instala la app: Compartir → "Añadir a pantalla de inicio". Luego abre desde el ícono y activa los avisos.' :
          'Para que te avise a la hora del recordatorio, permite las notificaciones.')) + '</p>' +
      (perm() === 'default' && !(isIOS && !isStandalone()) ? '<button class="btn primary sm" style="align-self:flex-start;margin-top:8px" data-act="enable">Permitir avisos</button>' : '') + '</section>';
  }

  const pending = today.filter((k) => !k.done).length;
  h += '<div class="grid2"><section class="card" aria-label="Lo importante hoy"><div class="card-h"><h2>Lo importante hoy</h2><span>' + (today.length - pending) + ' de ' + today.length + ' hechas</span></div>';
  if (!today.length) h += '<div class="empty">Nada para hoy. Usa la barra de arriba para capturar algo o ponerle un recordatorio.</div>';
  else h += '<div class="hint">Desliza a la derecha para marcar hecha, a la izquierda para pasar a mañana. Toca para editar.</div>' + today.map((k) => taskRow(k, 'task')).join('');
  h += '</section>';

  h += '<section class="card warn" aria-label="Próximos recordatorios"><div class="card-h"><h2>No se te pase</h2></div>';
  const soonList = db.tasks.filter((k) => k.remind && k.due && k.due > t && !k.done).sort((a, b) => a.due - b.due).slice(0, 6);
  h += soonList.length ? soonList.map((k) => '<div class="up-row"><span>' + esc(k.title) + '</span><strong>' + esc(fmtWhen(k.due)) + '</strong></div>').join('')
    : '<div class="empty" style="color:var(--warn-ink)">Sin recordatorios próximos.</div>';
  h += '</section></div>';

  if (upcoming.length) h += '<section class="card"><div class="card-h"><h2>Próximos días</h2><span>' + upcoming.length + '</span></div>' + upcoming.map((k) => taskRow(k, 'task')).join('') + '</section>';
  if (later.length) h += '<section class="card"><div class="card-h"><h2>Para mañana</h2><span>' + later.length + '</span></div><div class="hint">Desliza a la derecha para traerla a hoy.</div>' + later.map((k) => taskRow(k, 'later')).join('') + '</section>';
  return h;
}

function renderBandeja() {
  let h = '<section class="card"><div class="card-h"><h2>Por clasificar</h2><span>' + db.inbox.length + '</span></div>';
  if (!db.inbox.length) return h + '<div class="empty">Bandeja vacía. Todo está en su lugar.</div></section>';
  h += db.inbox.map((i) => '<div class="item"><div class="txt">' + esc(i.text) + '</div>' +
    '<button class="btn primary sm" data-act="toTask" data-id="' + i.id + '">Pasar a Hoy</button>' +
    '<button class="btn ghost sm" data-act="toRemind" data-id="' + i.id + '">Recordar…</button>' +
    '<button class="btn ghost sm" data-act="toNote" data-id="' + i.id + '">Guardar como nota</button>' +
    '<button class="btn danger sm" data-act="drop" data-id="' + i.id + '">Descartar</button></div>').join('');
  return h + '</section>';
}

function renderNotas() {
  if (!db.notes.length) return '<section class="card"><div class="empty">Aún no hay notas. Captura una idea y guárdala como nota desde la Bandeja.</div></section>';
  return '<div class="notes">' + db.notes.map((n) => '<article class="note"><div class="tag">' + esc(n.tag || 'Nota') + '</div><p>' + esc(n.text) + '</p>' +
    '<button class="btn danger sm" data-act="delNote" data-id="' + n.id + '">Eliminar</button></article>').join('') + '</div>';
}

const VIEWS = { hoy: renderHoy, bandeja: renderBandeja, notas: renderNotas };

function render() {
  $('#view').innerHTML = VIEWS[view]();
  const t = now(), eod = endOfToday();
  const pending = db.tasks.filter((k) => !k.done && !k.later && (!k.due || k.due <= eod)).length;
  const urgent = db.tasks.filter((k) => !k.done && !k.later && (k.urgent || (k.due && k.due <= eod && k.due - t < 3600e3))).length;
  const hr = new Date().getHours();
  const greet = hr < 12 ? 'Buenos días' : hr < 19 ? 'Buenas tardes' : 'Buenas noches';
  $('#title').textContent = view === 'hoy' ? greet : view === 'bandeja' ? 'Bandeja de entrada' : 'Notas';
  $('#subtitle').textContent = view === 'hoy'
    ? (pending ? 'Tienes ' + pending + (pending === 1 ? ' pendiente' : ' pendientes') + (urgent ? ' y ' + urgent + (urgent === 1 ? ' urgente.' : ' urgentes.') : '.') : 'Todo al día. Buen trabajo.')
    : view === 'bandeja' ? 'Decide qué hacer con cada cosa que capturaste.' : 'Ideas y recursos guardados.';
  $('#dateChip').textContent = cap1(new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }));
  document.querySelectorAll('#nav [data-view]').forEach((b) => {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const counts = { hoy: pending, bandeja: db.inbox.length, notas: db.notes.length };
  document.querySelectorAll('[data-badge]').forEach((b) => { const n = counts[b.dataset.badge]; b.textContent = n ? n : ''; });
  document.title = (pending ? '(' + pending + ') ' : '') + 'Segundo Cerebro';
}

/* ---------- acciones de tareas ---------- */
function toggleDone(id) {
  const t = getTask(id); if (!t) return;
  act(t.done ? 'Tarea reabierta' : 'Tarea hecha', () => { t.done = !t.done; if (t.done) t.ack = true; });
}
function postpone(id) {
  const t = getTask(id); if (!t || t.done) return;
  act('Pasada a mañana', () => { t.later = true; t.laterDay = dayKey(now()); });
}
function bringToday(id) {
  const t = getTask(id); if (!t) return;
  act('Traída a hoy', () => { t.later = false; });
}
function newTask(title, extra) {
  return Object.assign({ id: uid(), title, area: 'none', urgent: false, done: false, later: false, remind: false, due: null, notified: false, ack: false, createdAt: now() }, extra || {});
}

/* gestos de deslizar */
let suppressClick = false;
function initSwipe(root) {
  let st = null;
  root.addEventListener('pointerdown', (e) => {
    const sw = e.target.closest('.swipe');
    if (!sw || e.target.closest('button,input,a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    st = { sw, row: sw.querySelector('.row'), x0: e.clientX, y0: e.clientY, dx: 0, moved: false, pid: e.pointerId };
  });
  root.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.pid) return;
    const dx = e.clientX - st.x0, dy = e.clientY - st.y0;
    if (!st.moved) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { st = null; return; }
      st.moved = true; dragging = true;
      try { st.sw.setPointerCapture(e.pointerId); } catch (x) { /* ignorar */ }
      st.sw.classList.add('drag');
    }
    st.dx = Math.max(-180, Math.min(180, dx));
    st.row.style.transform = 'translateX(' + st.dx + 'px)';
    st.sw.dataset.dir = st.dx > 0 ? 'r' : 'l';
  });
  const end = (e) => {
    if (!st || e.pointerId !== st.pid) return;
    const s = st; st = null;
    if (!s.moved) return;
    dragging = false; suppressClick = true; setTimeout(() => { suppressClick = false; }, 0);
    s.row.style.transform = '';
    s.sw.classList.remove('drag'); delete s.sw.dataset.dir;
    const th = Math.min(90, s.sw.offsetWidth * 0.3), id = s.sw.dataset.id, mode = s.sw.dataset.mode;
    if (e.type === 'pointercancel') return;
    if (s.dx > th) { mode === 'later' ? bringToday(id) : toggleDone(id); }
    else if (s.dx < -th && mode !== 'later') postpone(id);
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('click', (e) => {
    if (suppressClick) return;
    const sw = e.target.closest('.swipe');
    if (sw && !e.target.closest('button')) openEditor(sw.dataset.id);
  });
  root.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('row')) {
      e.preventDefault(); openEditor(e.target.closest('.swipe').dataset.id);
    }
  });
}

/* botones dentro de las vistas */
$('#view').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.dataset.id, a = b.dataset.act;
  if (a === 'enable') { const p = await askPermission(); toast(p === 'granted' ? 'Avisos activados' : 'No se activaron los avisos'); render(); }
  else if (a === 'mdone') toggleDone(id);
  else if (a === 'ack') { const t = getTask(id); if (t) { t.ack = true; save(); render(); } }
  else if (a === 'snooze') { const t = getTask(id); if (t) act('Recordatorio en 10 minutos', () => { t.due = now() + 10 * 60000; t.notified = false; t.ack = false; }); }
  else if (a === 'toTask') { const i = db.inbox.find((x) => x.id === id); if (i) act('Pasada a Hoy', () => { db.tasks.push(newTask(i.text)); db.inbox = db.inbox.filter((x) => x.id !== id); }); }
  else if (a === 'toRemind') { const i = db.inbox.find((x) => x.id === id); if (i) openEditor(null, i); }
  else if (a === 'toNote') { const i = db.inbox.find((x) => x.id === id); if (i) act('Guardada como nota', () => { db.notes.unshift({ id: uid(), tag: 'Nota', text: i.text, createdAt: now() }); db.inbox = db.inbox.filter((x) => x.id !== id); }); }
  else if (a === 'drop') act('Descartada', () => { db.inbox = db.inbox.filter((x) => x.id !== id); });
  else if (a === 'delNote') act('Nota eliminada', () => { db.notes = db.notes.filter((x) => x.id !== id); });
});

/* ---------- captura ---------- */
const capText = $('#capText'), capWhen = $('#capWhen'), capRow = $('#capRow'), capBell = $('#capBell');
function setBell(open) { capRow.hidden = !open; capBell.setAttribute('aria-expanded', String(open)); }
capBell.addEventListener('click', () => setBell(capRow.hidden));

function chipTimes() {
  const n = now(), d = new Date(); d.setHours(18, 0, 0, 0);
  const tm = new Date(); tm.setDate(tm.getDate() + 1); tm.setHours(9, 0, 0, 0);
  const list = [['En 10 min', n + 10 * 60000], ['En 1 hora', n + 60 * 60000]];
  if (d.getTime() > n + 60 * 60000) list.push(['Hoy 18:00', d.getTime()]);
  list.push(['Mañana 9:00', tm.getTime()]);
  return list;
}
$('#capChips').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  capWhen.value = toInput(Math.floor(Number(b.dataset.t) / 60000) * 60000);
});
function renderChips() {
  $('#capChips').innerHTML = chipTimes().map(([l, t]) => '<button type="button" data-t="' + t + '">' + l + '</button>').join('');
}
capBell.addEventListener('click', renderChips);

$('#capture').addEventListener('submit', async (e) => {
  e.preventDefault();
  unlockAudio();
  const text = capText.value.trim();
  if (!text) { capText.focus(); return; }
  const due = fromInput(capWhen.value);
  if (due) {
    if (due <= now()) { toast('Esa hora ya pasó. Elige una hora futura.'); return; }
    db.tasks.push(newTask(text, { due, remind: true }));
    save(); capText.value = ''; capWhen.value = ''; setBell(false);
    if (view !== 'hoy') view = 'hoy';
    render();
    const p = await askPermission();
    toast('Recordatorio guardado: ' + fmtWhen(due) + (p === 'granted' ? '' : ' · activa los avisos para que suene'));
    render();
  } else {
    db.inbox.unshift({ id: uid(), text, createdAt: now() });
    save(); capText.value = ''; render();
    toast('Guardado en la bandeja');
  }
  capText.focus();
});

/* ---------- editor de tarea ---------- */
const ed = $('#editor');
let editing = null; /* { task, isNew, inboxId } */
function openEditor(id, fromInbox) {
  let task, isNew = false;
  if (fromInbox) { task = newTask(fromInbox.text, { remind: true }); isNew = true; }
  else { const t = getTask(id); if (!t) return; task = Object.assign({}, t); }
  editing = { task, isNew, inboxId: fromInbox ? fromInbox.id : null };
  $('#edHead').textContent = isNew ? 'Nuevo recordatorio' : 'Editar tarea';
  $('#edTitle').value = task.title;
  $('#edWhen').value = task.due ? toInput(task.due) : '';
  $('#edRemind').checked = !!task.remind;
  $('#edUrgent').checked = !!task.urgent;
  $('#edArea').value = task.area || 'none';
  $('#edDelete').hidden = isNew;
  ed.showModal();
  $('#edTitle').focus();
}
$('#edCancel').addEventListener('click', () => ed.close());
ed.addEventListener('click', (e) => { if (e.target === ed) ed.close(); });
ed.addEventListener('close', () => { editing = null; render(); });
$('#edWhen').addEventListener('input', () => { if ($('#edWhen').value) $('#edRemind').checked = true; });
$('#edForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editing) return;
  const title = $('#edTitle').value.trim(); if (!title) return;
  const due = fromInput($('#edWhen').value);
  const remind = $('#edRemind').checked && !!due;
  const t = editing.task, dueChanged = t.due !== due || (!t.remind && remind);
  if (remind && dueChanged && due <= now()) { toast('Esa hora ya pasó. Elige una hora futura.'); return; }
  Object.assign(t, { title, due, remind, urgent: $('#edUrgent').checked, area: $('#edArea').value });
  if (dueChanged) { t.notified = false; t.ack = false; }
  if (editing.isNew) { db.tasks.push(t); db.inbox = db.inbox.filter((x) => x.id !== editing.inboxId); }
  else { const i = db.tasks.findIndex((x) => x.id === t.id); if (i >= 0) db.tasks[i] = t; }
  const wasNew = editing.isNew;
  save(); ed.close();
  if (wasNew) toast(remind ? 'Recordatorio guardado: ' + fmtWhen(due) : 'Pasada a Hoy');
  if (remind) { await askPermission(); render(); }
});
$('#edDelete').addEventListener('click', () => {
  if (!editing) return;
  const id = editing.task.id; ed.close();
  act('Tarea eliminada', () => { db.tasks = db.tasks.filter((x) => x.id !== id); });
});
$('#edCal').addEventListener('click', () => {
  if (!editing) return;
  const due = fromInput($('#edWhen').value);
  if (!due) { toast('Primero elige fecha y hora.'); return; }
  downloadICS(Object.assign({}, editing.task, { title: $('#edTitle').value.trim() || editing.task.title, due }));
  toast('Abre el archivo descargado para añadirlo a tu calendario');
});

/* ---------- ajustes ---------- */
const st = $('#settings');
function renderSettings() {
  const p = perm();
  $('#notifState').textContent = p === 'granted' ? 'Avisos activados en este dispositivo.' : p === 'denied' ? 'Avisos bloqueados por el navegador.' : p === 'unsupported' ? 'Este navegador no admite notificaciones.' : 'Avisos sin activar.';
  $('#notifEnable').hidden = p !== 'default';
  $('#notifTest').hidden = p !== 'granted';
  $('#notifHelp').textContent =
    (isIOS && !isStandalone() ? 'iPhone: instala la app (Compartir → Añadir a pantalla de inicio) y ábrela desde el ícono para poder recibir avisos. ' : '') +
    'Los avisos suenan cuando la app está abierta o en segundo plano. Para recordatorios críticos con la app cerrada, usa "Añadir al calendario" al editar la tarea.';
}
$('#openSettings').addEventListener('click', () => { renderSettings(); st.showModal(); });
$('#stClose').addEventListener('click', () => st.close());
st.addEventListener('click', (e) => { if (e.target === st) st.close(); });
$('#notifEnable').addEventListener('click', async () => { await askPermission(); renderSettings(); render(); });
$('#notifTest').addEventListener('click', async () => {
  unlockAudio(); beep();
  const ok = await showSystemNotification('Recordatorio de prueba', 'Así te va a avisar Segundo Cerebro.', 'test');
  toast(ok ? 'Aviso de prueba enviado' : 'No se pudo mostrar el aviso');
});
$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'segundo-cerebro-' + toInput(now()).slice(0, 10) + '.json';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});
$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const clean = sanitize(d);
    if (!clean) throw new Error('formato');
    if (!confirm('Esto reemplaza los datos actuales de este dispositivo (' + clean.tasks.length + ' tareas, ' + clean.inbox.length + ' en bandeja, ' + clean.notes.length + ' notas). ¿Continuar?')) return;
    db = clean;
    save(); st.close(); render(); toast('Copia importada');
  } catch (err) { toast('Ese archivo no es una copia válida.'); }
});
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#installBlock').hidden = false; });
$('#installBtn').addEventListener('click', async () => { if (installEvt) { installEvt.prompt(); installEvt = null; $('#installBlock').hidden = true; } });

/* ---------- navegación y arranque ---------- */
$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]'); if (!b) return;
  view = b.dataset.view; render(); window.scrollTo(0, 0);
});
document.addEventListener('pointerdown', unlockAudio, { once: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(true); });
window.addEventListener('focus', () => tick(true));
setInterval(() => tick(false), 15000);

initSwipe($('#view'));
renderChips();
tick(true);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
