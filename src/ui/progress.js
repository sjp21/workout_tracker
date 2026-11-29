import { INTENSITY_GUIDE, SESSION_TYPES, INTERVAL_TYPES, PLAN_WEEKS, TARGET_RPE, typeLabel } from '../data/cardioPlan.js';
import {
  planSchedule, plannedFor, scheduleNote, sessionsInWeek, matchPlan, allWeeks, flatFlags,
  parseMileTime, formatMileTime
} from '../lib/progress.js';
import { prescribe, lastLine, fmtSpeed } from '../lib/cardioRx.js';
import { todayKey } from '../lib/nutrition.js';
import { mondayOf } from '../lib/volume.js';
import { addDays } from '../lib/cardio.js';
import { defaultProgress } from '../storage/migrations.js';
import { ctx } from './ctx.js';
import { openModal, closeModal } from './modals.js';

// Progress tab: the 12-week treadmill plan, run like the Train tab. The app
// picks the next planned session, sets its speeds and incline from your last
// one (src/lib/cardioRx.js), and you log what happened with a few taps.
// Cards top to bottom: this week, up next, flags, this week's log, check-in,
// weeks table.

const PAIN_NOTE = "Pain logged — the next one is set a step easier. If it keeps hurting, get it checked.";

// One-shot message shown on the next render (e.g. after a save).
let flash = null;
// Which planned slot the Up-next card shows, when you tap a different one.
// In memory only, like the Train tab's day browsing: { week, index }.
let chosen = null;

const esc = (str) =>
  String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function progress() {
  // The migration guarantees state.progress; this covers a remote blob that
  // predates v3 sneaking past it.
  if (!ctx.state.progress) ctx.state.progress = defaultProgress();
  return ctx.state.progress;
}

const bodyweight = () => (Array.isArray(ctx.state.bodyweight) ? ctx.state.bodyweight : []);

// Everything the Progress tab and the Today card need about this week.
// Each slot carries its prescription (rx) and, once done, the logged session.
export function thisWeekStatus(today = todayKey()) {
  const p = progress();
  const week = mondayOf(today);
  const sched = planSchedule(p, today).get(week) || null;
  const planWeek = sched ? sched.planWeek : 0;
  const entry = sched ? plannedFor(planWeek) : null;
  const logged = sessionsInWeek(p.sessions, week);
  const slots = matchPlan(entry?.sessions, logged).map((slot) => {
    const s = entry?.recovery ? { ...slot, recovery: true } : slot;
    return {
      ...s,
      rx: s.done ? null : prescribe(s, p.sessions, today),
      logged: s.done ? logged.find((x) => x.id === s.sessionId) || null : null
    };
  });
  const required = slots.filter((s) => !s.optional);
  const nextIdx = [
    slots.findIndex((s) => !s.done && !s.optional),
    slots.findIndex((s) => !s.done)
  ].find((i) => i !== -1) ?? -1;
  return {
    week,
    planWeek,
    entry,
    reason: sched?.reason || null,
    slots,
    done: required.filter((s) => s.done).length,
    planned: required.length,
    nextIdx,
    next: nextIdx === -1 ? null : slots[nextIdx]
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

const ACTION_LABELS = {
  first: 'start here',
  up: '+ progress',
  down: '↓ back off',
  hold: '→ hold',
  cap: '⤒ go harder',
  restart: '↺ ease in'
};
const ACTION_CLASS = { first: 'hold', up: 'up', cap: 'up', down: 'down', restart: 'down', hold: 'hold' };

function chosenIdx(status) {
  if (chosen && chosen.week === status.week) {
    const slot = status.slots[chosen.index];
    if (slot && !slot.done) return chosen.index;
  }
  chosen = null;
  return status.nextIdx;
}

export function renderProgress() {
  const view = document.getElementById('progressView');
  if (!view) return;
  progress();
  const status = thisWeekStatus();
  const idx = chosenIdx(status);
  const message = flash;
  flash = null;

  view.innerHTML = `
    ${renderThisWeek(status, idx)}
    ${message ? `<div class="cardio-suggest prog-flash" id="progFlash">${esc(message)}</div>` : ''}
    ${renderUpNext(status, idx)}
    ${renderFlags()}
    ${renderSessions(status.week)}
    ${renderCheckIn()}
    ${renderWeeks()}
  `;

  view.querySelectorAll('[data-slot]').forEach((el) =>
    el.addEventListener('click', () => {
      const i = Number(el.dataset.slot);
      if (status.slots[i].done) return;
      chosen = { week: status.week, index: i };
      renderProgress();
      document.getElementById('upNext')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }));

  if (idx !== -1) bindUpNext(view, status, status.slots[idx]);

  view.querySelector('#progLogBtn')?.addEventListener('click', () => openProgressLog({ type: 'other' }));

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

function slotTitle(s) {
  return `${typeLabel(s.type)} · ${s.minutes} min${s.optional ? ' · <em>optional</em>' : ''}`;
}

function renderThisWeek({ planWeek, entry, slots, reason, done, planned }, idx) {
  const heading = weekHeading(planWeek, entry?.phase);
  const note = scheduleNote(reason);
  const noteHtml = note ? `<div class="progress-suggest ${note.action}" style="margin-top:0;margin-bottom:10px;">${esc(note.text)}</div>` : '';
  if (!entry) {
    return `
      <div class="today-card">
        <div class="tc-head"><div class="tc-title">This week</div><div class="tc-sub">${esc(heading)}</div></div>
        ${noteHtml}
        <div class="tc-body">${planWeek > PLAN_WEEKS
          ? 'Run the mile test again, compare it with weeks 0, 6 and 12, then plan the next block.'
          : 'No plan this week.'}</div>
      </div>
    `;
  }
  const allDone = planned > 0 && done === planned;
  return `
    <div class="today-card">
      <div class="tc-head"><div class="tc-title">This week</div><div class="tc-sub">${esc(heading)}</div></div>
      ${noteHtml}
      <div class="plan-list">
        ${slots.map((s, i) => `
          <button type="button" class="plan-row${s.done ? ' done' : ''}${i === idx ? ' active' : ''}" data-slot="${i}">
            <span class="plan-check">${s.done ? '✓' : i === idx ? '▶' : '○'}</span>
            <span class="plan-text">
              <span class="plan-type">${slotTitle(s)}</span>
              <span class="plan-target">${esc(s.done ? (s.logged ? lastLine(s.logged) : 'done') : s.rx?.summary || '')}</span>
            </span>
          </button>
        `).join('')}
      </div>
      ${allDone ? `<div class="tc-body" style="margin-top:10px;">Week done ✓ ${planWeek === 0 ? 'Week 1' : planWeek < PLAN_WEEKS ? `Week ${planWeek + 1}` : 'The final retest'} starts Monday.</div>` : ''}
    </div>
  `;
}

const rpeTarget = (type) => (type === 'easy' ? '4–5' : String(TARGET_RPE[type] ?? ''));
const speedLabel = (type) =>
  type === 'easy' ? 'Speed (mph)' : type === 'test' ? 'Start speed (mph)' : type === 'runwalk' ? 'Jog speed (mph)' : 'Hard speed (mph)';
const guideFor = (type) =>
  type === 'easy' ? INTENSITY_GUIDE.easy : type === 'runwalk' ? INTENSITY_GUIDE.jog : type === 'test' ? 'Mile: as hard as you can hold, RPE 9.' : INTENSITY_GUIDE.hard;

function stepper(id, value, step, inputmode = 'decimal') {
  return `
    <div class="stepper">
      <button type="button" class="step-btn" data-for="${id}" data-step="-${step}" aria-label="Less">−</button>
      <input type="number" inputmode="${inputmode}" step="${step}" id="${id}" value="${value ?? ''}" />
      <button type="button" class="step-btn" data-for="${id}" data-step="${step}" aria-label="More">+</button>
    </div>
  `;
}

function numButtons(cls, field) {
  return Array.from({ length: 10 }, (_, i) => i + 1)
    .map((n) => `<button type="button" class="mood-btn mood-num ${cls}" data-field="${field}" data-val="${n}">${n}</button>`)
    .join('');
}

function renderUpNext(status, idx) {
  if (idx === -1) return '';
  const slot = status.slots[idx];
  const rx = slot.rx;
  const isInt = INTERVAL_TYPES.includes(slot.type);
  const bigNumber = `${fmtSpeed(rx.speedMph)}<span class="rx-unit"> mph</span>`;
  return `
    <div class="exercise open cardio-session" id="upNext">
      <div class="ex-head" style="cursor:default;">
        <div>
          <div class="ex-name">${typeLabel(slot.type)}${slot.label ? ` · ${esc(slot.label)}` : ''}</div>
          <div class="ex-tags">
            <span class="ex-tag">up next</span>
            <span class="ex-tag">${slot.minutes} min</span>
            ${isInt ? `<span class="ex-tag">${slot.intervals} reps</span>` : ''}
            <span class="ex-tag">${rx.inclinePct}% incline</span>
            ${slot.optional ? '<span class="ex-tag">optional</span>' : ''}
          </div>
        </div>
        <div class="ex-suggest">
          <div class="weight">${bigNumber}</div>
          <div class="label">${ACTION_LABELS[rx.action] || ''}</div>
        </div>
      </div>
      <div class="ex-body">
        ${rx.last ? `<div class="last-session">Last ${typeLabel(slot.type).toLowerCase()}: <span>${esc(lastLine(rx.last))}</span></div>` : ''}
        <div class="rx-steps">
          ${rx.steps.map((st) => `
            <div class="rx-step">
              <div class="rx-step-label">${esc(st.label)}</div>
              <div class="rx-step-text">${esc(st.text)}${st.sub ? `<div class="rx-step-sub">${esc(st.sub)}</div>` : ''}</div>
            </div>
          `).join('')}
        </div>
        <div class="progress-suggest ${ACTION_CLASS[rx.action] || 'hold'}">${esc(rx.message)}</div>
        <div class="plan-guide">${esc(guideFor(slot.type))}</div>

        <div class="rx-log food-form">
          <div class="rx-log-head">Done? Log it — only change what was different</div>
          <div class="food-form-row">
            <div class="two-col">
              <div><label class="field-label">${speedLabel(slot.type)}</label>${stepper('rxSpeed', fmtSpeed(rx.speedMph), '0.1')}</div>
              <div><label class="field-label">Incline (%)</label>${stepper('rxIncline', rx.inclinePct, '0.5')}</div>
            </div>
            <div class="two-col">
              <div><label class="field-label">Minutes</label>${stepper('rxMin', slot.minutes, '1', 'numeric')}</div>
              ${isInt ? `<div><label class="field-label">Reps done (of ${slot.intervals})</label>${stepper('rxReps', slot.intervals, '1', 'numeric')}</div>` : ''}
              ${slot.type === 'test' ? `<div><label class="field-label">Mile time (mm:ss) *</label><input type="text" inputmode="numeric" id="rxMile" placeholder="10:30" /></div>` : ''}
            </div>
            <div>
              <label class="field-label">How hard was it? RPE * · target ${rpeTarget(slot.type)}${isInt ? ' on the work parts' : ''}</label>
              <div class="mood-row">${numButtons('rpe-pick', 'rpe')}</div>
            </div>
            <div>
              <label class="field-label">Mood before (1–10) — optional</label>
              <div class="mood-row">${numButtons('mood-pick', 'moodBefore')}</div>
            </div>
            <div>
              <label class="field-label">Mood after (1–10) — optional</label>
              <div class="mood-row">${numButtons('mood-pick', 'moodAfter')}</div>
            </div>
            <button type="button" class="mood-btn pain-btn" id="rxPain">shins / knees / feet hurt</button>
            <details class="rx-more">
              <summary>Heart rate, note</summary>
              <div class="two-col" style="margin-top:8px;">
                <div><label class="field-label">End heart rate</label><input type="number" inputmode="numeric" id="rxHr" placeholder="bpm" /></div>
                <div><label class="field-label">Note</label><input type="text" id="rxNote" placeholder="" /></div>
              </div>
            </details>
          </div>
          <button class="add-btn" id="rxSave">Save session</button>
        </div>
      </div>
    </div>
  `;
}

function bindUpNext(view, status, slot) {
  const $ = (id) => view.querySelector(`#${id}`);
  const picks = { rpe: null, moodBefore: null, moodAfter: null };
  let pain = false;

  view.querySelectorAll('.step-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const input = $(b.dataset.for);
      const step = Number(b.dataset.step);
      const decimals = String(b.dataset.step).includes('.') ? 1 : 0;
      const cur = input.value === '' ? 0 : Number(input.value);
      input.value = Math.max(0, cur + step).toFixed(decimals);
    }));

  view.querySelectorAll('#upNext .mood-num').forEach((b) =>
    b.addEventListener('click', () => {
      const field = b.dataset.field;
      const val = Number(b.dataset.val);
      picks[field] = picks[field] === val ? null : val;
      view.querySelectorAll(`#upNext .mood-num[data-field="${field}"]`).forEach((x) =>
        x.classList.toggle('sel', Number(x.dataset.val) === picks[field]));
    }));

  $('rxPain').addEventListener('click', () => {
    pain = !pain;
    $('rxPain').classList.toggle('sel', pain);
  });

  $('rxSave').addEventListener('click', () => {
    const raw = (id) => ($(id) ? $(id).value.trim() : '');
    const num = (id) => (raw(id) === '' ? null : Number(raw(id)));
    const isInt = INTERVAL_TYPES.includes(slot.type);

    if (picks.rpe == null) return alert(`Tap how hard it was (RPE). Target for this one: ${rpeTarget(slot.type)}.`);
    const minutes = num('rxMin');
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) return alert('Enter minutes between 1 and 600.');
    const speed = num('rxSpeed');
    if (!(speed >= 0.5 && speed <= 15)) return alert('Speed must be 0.5–15 mph.');
    const incline = num('rxIncline');
    if (!(incline >= 0 && incline <= 15) || !Number.isInteger(incline * 2)) return alert('Incline must be 0–15%, in steps of 0.5.');

    const session = {
      id: newId(),
      date: todayKey(),
      type: slot.type,
      minutes,
      rpe: picks.rpe,
      speedMph: Math.round(speed * 10) / 10,
      inclinePct: incline,
      rx: {
        speedMph: slot.rx.speedMph,
        inclinePct: slot.rx.inclinePct,
        minutes: slot.minutes,
        planWeek: status.planWeek,
        ...(isInt && { intervals: slot.intervals, workSec: slot.workSec })
      }
    };
    if (isInt) {
      const reps = num('rxReps');
      if (!Number.isInteger(reps) || reps < 0 || reps > 50) return alert('Reps done must be a whole number from 0 to 50.');
      session.intervalsPlanned = slot.intervals;
      session.intervalsDone = Math.min(reps, 50);
    }
    if (slot.type === 'test') {
      const sec = parseMileTime(raw('rxMile'));
      if (sec == null) return alert('Enter the mile time as mm:ss, e.g. 10:30.');
      session.mileTimeSec = sec;
    }
    if (picks.moodBefore != null) session.moodBefore = picks.moodBefore;
    if (picks.moodAfter != null) session.moodAfter = picks.moodAfter;
    const hr = num('rxHr');
    if (hr != null) {
      if (!Number.isInteger(hr) || hr < 40 || hr > 230) return alert('End heart rate must be a whole number from 40 to 230 bpm.');
      session.hrEnd = hr;
    }
    if (pain) session.pain = true;
    const note = raw('rxNote');
    if (note) session.note = note;

    progress().sessions.push(session);
    ctx.commit();
    chosen = null;
    flash = pain ? PAIN_NOTE : `Saved ✓ ${typeLabel(slot.type)}. The next one is set from this session.`;
    renderProgress();
    document.getElementById('progFlash')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  });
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
      <button class="tc-action" id="progLogBtn">Log something off-plan</button>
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
    <div class="sub">off-plan or by hand · * required · tap a mood again to clear</div>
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

  document.querySelectorAll('#modalContent .mood-num').forEach((b) =>
    b.addEventListener('click', () => {
      const field = b.dataset.field;
      const val = Number(b.dataset.val);
      picks[field] = picks[field] === val ? null : val;
      document.querySelectorAll(`#modalContent .mood-num[data-field="${field}"]`).forEach((x) =>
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
