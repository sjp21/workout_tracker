import { INTENSITY_GUIDE, SESSION_TYPES, INTERVAL_TYPES, PLAN_WEEKS, typeLabel } from '../data/cardioPlan.js';
import {
  planWeekFor, planEntryForWeek, sessionsInWeek, matchPlan, allWeeks, flatFlags,
  parseMileTime, formatMileTime
} from '../lib/progress.js';
import { todayKey } from '../lib/nutrition.js';
import { mondayOf } from '../lib/volume.js';
import { addDays } from '../lib/cardio.js';
import { defaultProgress } from '../storage/migrations.js';
import { ctx } from './ctx.js';
import { openModal, closeModal } from './modals.js';

// Progress tab: the 12-week treadmill plan. Cards top to bottom: this week's
// planned sessions, flags, log button, this week's log, check-in, weeks table.

const PAIN_NOTE = "Walk the jog parts next time until it's gone. If it keeps hurting, get it checked.";

// One-shot message shown on the next render (e.g. the pain note after a save).
let flash = null;

const esc = (str) =>
  String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function progress() {
  // The migration guarantees state.progress; this covers a remote blob that
  // predates v3 sneaking past it.
  if (!ctx.state.progress) ctx.state.progress = defaultProgress();
  return ctx.state.progress;
}

const bodyweight = () => (Array.isArray(ctx.state.bodyweight) ? ctx.state.bodyweight : []);

// Everything the This-week card and the Today card need.
export function thisWeekStatus(today = todayKey()) {
  const p = progress();
  const week = mondayOf(today);
  const planWeek = planWeekFor(today, p.planStartWeek);
  const entry = planEntryForWeek(week, p.planStartWeek);
  const slots = matchPlan(entry?.sessions, sessionsInWeek(p.sessions, week));
  const required = slots.filter((s) => !s.optional);
  return {
    week,
    planWeek,
    entry,
    slots,
    done: required.filter((s) => s.done).length,
    planned: required.length,
    next: slots.find((s) => !s.done) || null
  };
}

export function weekHeading(planWeek, phase) {
  if (planWeek === 0) return 'Baseline';
  if (planWeek > PLAN_WEEKS) return 'Plan complete — retest and set the next block';
  return `Week ${planWeek} of ${PLAN_WEEKS} · ${phase}`;
}

const shortDate = (ymd) =>
  new Date(ymd + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const monthDay = (ymd) =>
  new Date(ymd + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function renderProgress() {
  const view = document.getElementById('progressView');
  if (!view) return;
  progress();
  const status = thisWeekStatus();
  const message = flash;
  flash = null;

  view.innerHTML = `
    ${renderThisWeek(status)}
    ${renderFlags()}
    ${renderLogCard(message)}
    ${renderSessions(status.week)}
    ${renderCheckIn()}
    ${renderWeeks()}
  `;

  view.querySelectorAll('[data-slot]').forEach((el) =>
    el.addEventListener('click', () => {
      const slot = status.slots[Number(el.dataset.slot)];
      openProgressLog({ type: slot.type, minutes: slot.minutes, intervalsPlanned: slot.intervals });
    }));

  view.querySelector('#progLogBtn')?.addEventListener('click', () =>
    openProgressLog({ type: status.next?.type || 'easy' }));

  view.querySelectorAll('[data-delete]').forEach((el) =>
    el.addEventListener('click', () => {
      if (!confirm('Delete this session?')) return;
      const p = progress();
      p.sessions = p.sessions.filter((s) => s.id !== el.dataset.delete);
      ctx.commit();
      renderProgress();
    }));

  view.querySelector('#waistSave')?.addEventListener('click', () => {
    const inches = Math.round(parseFloat(view.querySelector('#waistInput').value) * 10) / 10;
    if (!(inches >= 20 && inches <= 60)) return alert('Enter a waist measurement between 20 and 60 inches.');
    const date = todayKey();
    const p = progress();
    p.waist = (p.waist || []).filter((w) => w.date !== date);
    p.waist.push({ date, inches });
    p.waist.sort((a, b) => a.date.localeCompare(b.date));
    ctx.commit();
    renderProgress();
  });
}

function renderThisWeek({ planWeek, entry, slots }) {
  const heading = weekHeading(planWeek, entry?.phase);
  if (!entry) {
    return `
      <div class="today-card">
        <div class="tc-head"><div class="tc-title">This week</div><div class="tc-sub">${esc(heading)}</div></div>
        <div class="tc-body">${planWeek > PLAN_WEEKS
          ? 'Run the mile test again, compare it with weeks 0, 6 and 12, then plan the next block.'
          : 'No plan this week.'}</div>
      </div>
    `;
  }
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">This week</div><div class="tc-sub">${esc(heading)}</div></div>
      <div class="plan-list">
        ${slots.map((s, i) => `
          <button type="button" class="plan-row${s.done ? ' done' : ''}" data-slot="${i}">
            <span class="plan-check">${s.done ? '✓' : '○'}</span>
            <span class="plan-text">
              <span class="plan-type">${typeLabel(s.type)} · ${s.minutes} min${s.optional ? ' · <em>optional</em>' : ''}</span>
              <span class="plan-target">${esc(s.target)}</span>
            </span>
          </button>
        `).join('')}
      </div>
      <div class="plan-guide">Easy: ${esc(INTENSITY_GUIDE.easy)}<br/>Hard: ${esc(INTENSITY_GUIDE.hard)}</div>
    </div>
  `;
}

function renderFlags() {
  const flags = flatFlags(progress(), bodyweight(), todayKey());
  if (!flags.length) return '';
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">Flags</div><div class="tc-sub">change one thing</div></div>
      ${flags.map((f) => `<div class="cardio-suggest" data-flag="${f.metric}">${esc(f.message)}</div>`).join('')}
    </div>
  `;
}

function renderLogCard(message) {
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">Log session</div><div class="tc-sub">mood before → after</div></div>
      ${message ? `<div class="cardio-suggest" id="progFlash">${esc(message)}</div>` : ''}
      <button class="tc-action primary" id="progLogBtn">Log session</button>
    </div>
  `;
}

function sessionLine(s) {
  const bits = [`${s.minutes} min`, `RPE ${s.rpe}`];
  if (s.moodBefore != null || s.moodAfter != null) bits.push(`mood ${s.moodBefore ?? '–'} → ${s.moodAfter ?? '–'}`);
  if (s.speedMph != null) bits.push(`${s.speedMph} mph${s.inclinePct != null ? ` @ ${s.inclinePct}%` : ''}`);
  else if (s.inclinePct != null) bits.push(`@ ${s.inclinePct}%`);
  if (s.intervalsDone != null) bits.push(`${s.intervalsDone}${s.intervalsPlanned != null ? `/${s.intervalsPlanned}` : ''} reps`);
  if (s.mileTimeSec) bits.push(`mile ${formatMileTime(s.mileTimeSec)}`);
  if (s.pain) bits.push('pain');
  return bits.join(' · ');
}

function renderSessions(week) {
  const list = sessionsInWeek(progress().sessions, week);
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">This week's sessions</div><div class="tc-sub">${list.length} logged</div></div>
      ${list.length === 0 ? '<div class="tc-body" style="color:var(--ink-dim);">Nothing logged yet this week.</div>' : list.map((s) => `
        <div class="hist-row prog-session">
          <div class="date">${shortDate(s.date)} · ${typeLabel(s.type)}</div>
          <div class="data">${sessionLine(s)}
            <button type="button" class="prog-del" data-delete="${esc(s.id)}" aria-label="Delete session">×</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderCheckIn() {
  const waist = (progress().waist || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const last = waist[waist.length - 1] || null;
  const today = todayKey();
  const due = !last || last.date <= addDays(today, -14);
  const bw = bodyweight().slice().sort((a, b) => a.date.localeCompare(b.date));
  const lastBw = bw[bw.length - 1] || null;
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">Check-in</div><div class="tc-sub">waist every 2 weeks</div></div>
      <div class="tc-body">
        Waist${due ? ' <span class="due-tag">due</span>' : ''}
        <span style="color:var(--ink-dim);">${last ? `· last ${last.inches} in · ${monthDay(last.date)}` : '· no reading yet'}</span>
      </div>
      <div class="bw-row">
        <input type="number" inputmode="decimal" step="0.1" class="bw-input" id="waistInput" placeholder="inches" />
        <button class="tc-action primary" id="waistSave" style="margin-top:0;">Save</button>
      </div>
      <div class="tc-body" style="margin-top:10px;">
        Bodyweight: <strong>${lastBw ? `${lastBw.lb} lb` : '—'}</strong>
        <span style="color:var(--ink-dim);">${lastBw ? `· ${monthDay(lastBw.date)} · ` : '· '}log on Today</span>
      </div>
    </div>
  `;
}

const fmtNum = (x) => (x == null ? '' : (Math.round(x * 10) / 10).toString());
const fmtDelta = (x) => (x == null ? '' : `${x > 0 ? '+' : ''}${(Math.round(x * 10) / 10).toFixed(1)}`);

export function weeksTableHtml(weeks) {
  return `
    <div class="weeks-wrap">
      <table class="weeks-table">
        <thead><tr><th>Week</th><th>Done</th><th>Min</th><th>RPE</th><th>Mood Δ</th><th>Waist</th><th>Wt</th><th>Mile</th></tr></thead>
        <tbody>
          ${weeks.map((w) => `
            <tr>
              <td>${monthDay(w.week)} <span class="dim">(${(w.phase || w.planWeek > 0) ? w.planWeek : '–'})</span></td>
              <td>${w.planned ? `${w.done}/${w.planned}${w.optionalDone ? ` +${w.optionalDone}` : ''}` : ''}</td>
              <td>${w.minutes || ''}</td>
              <td>${fmtNum(w.avgRpe)}</td>
              <td>${fmtDelta(w.avgMoodDelta)}</td>
              <td>${fmtNum(w.waist)}</td>
              <td>${fmtNum(w.bodyweightLb)}</td>
              <td>${formatMileTime(w.mileTimeSec)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderWeeks() {
  const weeks = allWeeks(progress(), bodyweight(), todayKey());
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">Weeks</div><div class="tc-sub">newest first</div></div>
      ${weeksTableHtml(weeks)}
    </div>
  `;
}

// History button on the Progress tab: the full weeks table in the modal.
export function openProgressHistory() {
  const weeks = allWeeks(progress(), bodyweight(), todayKey());
  openModal(`
    <h2>Cardio Progress</h2>
    <div class="sub">${weeks.length} week${weeks.length === 1 ? '' : 's'} · Mon-anchored · plan # in brackets</div>
    ${weeksTableHtml(weeks)}
    <button class="nav-btn primary" style="width: 100%; margin-top: 16px;" id="closeBtn">Close</button>
  `);
  document.getElementById('closeBtn').addEventListener('click', closeModal);
}

// ---------- Log modal ----------

function moodButtons(field) {
  return Array.from({ length: 10 }, (_, i) => i + 1)
    .map((n) => `<button type="button" class="mood-btn mood-num" data-field="${field}" data-val="${n}">${n}</button>`)
    .join('');
}

export function openProgressLog(prefill = {}) {
  let type = prefill.type || 'easy';
  const picks = { moodBefore: null, moodAfter: null };
  let pain = false;

  openModal(`
    <h2>Log session</h2>
    <div class="sub">* required · tap a mood again to clear</div>
    <div class="food-form" style="margin-bottom:0;">
      <div class="food-form-row">
        <div>
          <label class="field-label">Type</label>
          <div class="mood-row seg-row">
            ${SESSION_TYPES.map((t) => `<button type="button" class="mood-btn type-btn" data-type="${t.key}">${t.label}</button>`).join('')}
          </div>
        </div>
        <div class="two-col">
          <div>
            <label class="field-label">Minutes *</label>
            <input type="number" inputmode="numeric" id="pgMin" placeholder="30" value="${prefill.minutes ?? ''}" />
          </div>
          <div>
            <label class="field-label">RPE 0–10 *</label>
            <input type="number" inputmode="numeric" id="pgRpe" min="0" max="10" placeholder="5" />
          </div>
        </div>
        <div>
          <label class="field-label">Mood before (1–10) — optional</label>
          <div class="mood-row">${moodButtons('moodBefore')}</div>
        </div>
        <div>
          <label class="field-label">Mood after (1–10) — optional</label>
          <div class="mood-row">${moodButtons('moodAfter')}</div>
        </div>
        <div class="two-col">
          <div>
            <label class="field-label">Speed (mph)</label>
            <input type="number" inputmode="decimal" step="0.1" id="pgSpeed" placeholder="3.3" />
          </div>
          <div>
            <label class="field-label">Incline (%)</label>
            <input type="number" inputmode="decimal" step="0.5" id="pgIncline" placeholder="8" />
          </div>
        </div>
        <div class="two-col" id="pgIntervalsRow">
          <div>
            <label class="field-label">Intervals done</label>
            <input type="number" inputmode="numeric" id="pgIntDone" placeholder="—" />
          </div>
          <div>
            <label class="field-label">Intervals planned</label>
            <input type="number" inputmode="numeric" id="pgIntPlanned" placeholder="—" value="${prefill.intervalsPlanned ?? ''}" />
          </div>
        </div>
        <div id="pgMileRow">
          <label class="field-label">Mile time (mm:ss) *</label>
          <input type="text" inputmode="numeric" id="pgMile" placeholder="8:42" />
        </div>
        <div class="two-col">
          <div>
            <label class="field-label">End heart rate (bpm)</label>
            <input type="number" inputmode="numeric" id="pgHr" placeholder="—" />
          </div>
          <div>
            <label class="field-label">Pain</label>
            <button type="button" class="mood-btn pain-btn" id="pgPain">shins/knees hurt</button>
          </div>
        </div>
        <div>
          <label class="field-label">Note — optional</label>
          <input type="text" id="pgNote" placeholder="" />
        </div>
      </div>
      <button class="add-btn" id="pgSave">Save session</button>
    </div>
  `);

  const $ = (id) => document.getElementById(id);

  const syncType = () => {
    document.querySelectorAll('.type-btn').forEach((b) => b.classList.toggle('sel', b.dataset.type === type));
    $('pgIntervalsRow').style.display = INTERVAL_TYPES.includes(type) ? '' : 'none';
    $('pgMileRow').style.display = type === 'test' ? '' : 'none';
  };
  syncType();

  document.querySelectorAll('.type-btn').forEach((b) =>
    b.addEventListener('click', () => {
      type = b.dataset.type;
      syncType();
    }));

  document.querySelectorAll('.mood-num').forEach((b) =>
    b.addEventListener('click', () => {
      const field = b.dataset.field;
      const val = Number(b.dataset.val);
      picks[field] = picks[field] === val ? null : val;
      document.querySelectorAll(`.mood-num[data-field="${field}"]`).forEach((x) =>
        x.classList.toggle('sel', Number(x.dataset.val) === picks[field]));
    }));

  $('pgPain').addEventListener('click', () => {
    pain = !pain;
    $('pgPain').classList.toggle('sel', pain);
  });

  $('pgSave').addEventListener('click', () => {
    const raw = (id) => $(id).value.trim();
    const num = (id) => (raw(id) === '' ? null : Number(raw(id)));

    const minutes = num('pgMin');
    const rpe = num('pgRpe');
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) return alert('Enter minutes between 1 and 600.');
    if (!Number.isInteger(rpe) || rpe < 0 || rpe > 10) return alert('Enter a whole-number RPE from 0 to 10. Easy days are 4–5.');

    const session = { id: newId(), date: todayKey(), type, minutes, rpe };
    if (picks.moodBefore != null) session.moodBefore = picks.moodBefore;
    if (picks.moodAfter != null) session.moodAfter = picks.moodAfter;

    const speed = num('pgSpeed');
    if (speed != null) {
      if (!(speed >= 0.5 && speed <= 15)) return alert('Speed must be 0.5–15 mph.');
      session.speedMph = Math.round(speed * 10) / 10;
    }
    const incline = num('pgIncline');
    if (incline != null) {
      if (!(incline >= 0 && incline <= 15) || !Number.isInteger(incline * 2)) return alert('Incline must be 0–15%, in steps of 0.5.');
      session.inclinePct = incline;
    }

    if (INTERVAL_TYPES.includes(type)) {
      const done = num('pgIntDone');
      const planned = num('pgIntPlanned');
      for (const v of [done, planned]) {
        if (v != null && (!Number.isInteger(v) || v < 0 || v > 50)) return alert('Intervals must be whole numbers from 0 to 50.');
      }
      if (planned != null) session.intervalsPlanned = planned;
      if (done != null) session.intervalsDone = done;
    }

    if (type === 'test') {
      const sec = parseMileTime(raw('pgMile'));
      if (sec == null) return alert('Enter the mile time as mm:ss, e.g. 8:42.');
      session.mileTimeSec = sec;
    }

    const hr = num('pgHr');
    if (hr != null) {
      if (!Number.isInteger(hr) || hr < 40 || hr > 230) return alert('End heart rate must be a whole number from 40 to 230 bpm.');
      session.hrEnd = hr;
    }
    if (pain) session.pain = true;
    const note = raw('pgNote');
    if (note) session.note = note;

    progress().sessions.push(session);
    ctx.commit();
    closeModal();
    if (pain) flash = PAIN_NOTE;
    renderProgress();
  });
}

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
