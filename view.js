// 프리셋 스탬프 패널: 그 답(지금 스와이프)을 만든 연결 프로필, 프리셋, 걸린 시간, 토큰, 추론, 토글, 번역을 한 곳에. 보일 줄은 설정의 패널 칸을 따름.
// 생성 정보는 접수 도장처럼 겹 테두리 칸 하나(머리에 PRESET STAMP 와 프리셋 이름, 아래 칸칸이 값). 잉크는 테마 인용색.
// 뒤를 어둡게 하지 않는 떠 있는 창(제목줄을 끌어 옮기고, 오른쪽 아래 모서리로 크기, 자리는 PC 와 휴대폰 따로 기억).
// 휴대폰도 같은 떠 있는 창(아래에서 올라오는 창이 아니라 PC 처럼). 처음엔 누른 메시지 바로 아래에 뜬다.
// 창은 하나만: 다른 답을 열면 내용만 바뀐다. 글은 모두 esc 로 넣는다(프롬프트 이름에 HTML 이 들어 있어도 그리지 않게).
import { dragWith, fit, bucket } from './window-drag.js';
import { togglesLine, NO_DIFF_NOTE, stampRows, translationRows } from './preset-stamp-info.js';

/** HTML 에 넣을 글: & < > " ' 를 바꾼다(속성 값 안에서도 안전하게 작은따옴표까지). null, undefined 는 빈 글 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** localStorage 읽기: 막혀 있거나(사생활 모드) 글이 깨졌으면 fallback */
function readStore(key, fallback = null) {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
}
/** localStorage 쓰기: 막혀 있거나 꽉 찼으면 조용히 넘긴다(편의용 기억이라 잃어도 동작은 같다) */
function writeStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

const POS_KEY = 'presetStamp.window';
const MIN = { w: 260, h: 240 };
const SIZE = { w: 340, h: 480 };

let win = null, shownId = null, offFrame = null, anchor = null;
let onMatch = null;   // 맞추기 버튼을 누르면 부를 것(지금 보이는 답의 것)

function savedPos() { return readStore(POS_KEY, {})?.[bucket()] || {}; }
function remember(patch) {
    const all = readStore(POS_KEY, {}) || {};
    all[bucket()] = { ...(all[bucket()] || {}), ...patch };
    writeStore(POS_KEY, all);
}

// ── 내용
const row = (label, value) => (value ? `<div class="pst-row"><span>${esc(label)}</span><span>${esc(value)}</span></div>` : '');

function toggleItem(name, enabled, change) {
    const cls = ['pst-tg', enabled ? 'pst-on' : 'pst-off', change ? `pst-${change}d` : ''].filter(Boolean).join(' ');
    const icon = enabled ? 'fa-circle-check' : 'fa-circle';
    const tag = change === 'on' ? '<em>새로 켠 것</em>' : change === 'off' ? '<em>끈 것</em>' : '';
    return `<div class="${cls}"><i class="fa-regular ${icon}" aria-hidden="true"></i><span>${esc(name)}</span>${tag}</div>`;
}

/** 지금 설정이 그 답 때와 다르면 무엇이 다른지와 그 답 때로 맞추는 버튼. match = { text, label }(없으면 줄 없음) */
function matchLine(match) {
    if (!match?.label) return '';
    return `<div class="pst-match"><span>${esc(match.text)}</span><button type="button" class="pst-same menu_button">${esc(match.label)}</button></div>`;
}

function toggleSection(info, match) {
    const toggles = info.stamp?.toggles;
    if (!Array.isArray(toggles)) return '<div class="pst-sec">토글</div><p class="pst-note">토글 기록이 없어요. 채팅 완성으로 새로 받은 답부터 적혀요.</p>';
    const diff = info.diff;
    // 바뀐 것을 위에 모으고, 아래는 나머지를 프리셋에 놓인 순서 그대로
    const changed = diff ? toggles.filter(t => diff.ids.has(t[0])).map(t => toggleItem(t[1], t[2], diff.ids.get(t[0]))) : [];
    const removed = diff ? diff.removed.map(name => toggleItem(name, 0, 'off')) : [];
    const all = toggles.filter(t => !diff?.ids.has(t[0])).map(t => toggleItem(t[1], t[2], ''));
    return `<div class="pst-sec">토글</div><p class="pst-sum">${esc(togglesLine(toggles, diff))}</p>${diff ? '' : `<p class="pst-note">${esc(NO_DIFF_NOTE)}</p>`}`
        + matchLine(match?.all ? null : match)
        + (changed.length + removed.length ? `<div class="pst-list pst-changed">${changed.join('')}${removed.join('')}</div>` : '')
        + `<div class="pst-list">${all.join('')}</div>`;
}

const rowsHtml = (rows) => rows.map(([label, value]) => row(label, value)).join('');

// ── 접수 도장 칸
// 칸 폭은 6칸 격자에서: 짧은 값은 셋째(2), 이름 같은 값은 반(3), 긴 값은 한 줄 전부(6). 줄 끝에 남는 자리는 그 줄 마지막 칸이 채운다
const SHORT = new Set(['일시', '걸린 시간', '토큰', '추론', '연결']);
const WIDE = new Set(['엔드포인트', '컨텍스트 템플릿', '지시 템플릿', '시스템 프롬프트']);
const spanOf = (label) => (SHORT.has(label) ? 2 : WIDE.has(label) ? 6 : 3);

const two = (n) => String(n).padStart(2, '0');
function shortTime(at) {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? '' : `${two(d.getMonth() + 1)}.${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** stampRows 줄을 도장 칸으로: 프리셋은 머리로, 시각은 짧게, 추론 세기와 추론 시간은 한 칸 */
function sealCells(rows, stamp) {
    const cells = [];
    let preset = '', effort = '', thought = '';
    for (const [label, value] of rows) {
        if (label === '프리셋') preset = value;
        else if (label === '생성 시작') cells.push(['일시', shortTime(stamp?.at) || value]);
        else if (label === '토큰 수') cells.push(['토큰', value]);
        else if (label === '추론 세기') effort = value;
        else if (label === '추론 시간') thought = value;
        else cells.push([label, value]);
    }
    if (effort || thought) cells.push(['추론', [effort, thought].filter(Boolean).join(', ')]);
    // 짧은 칸을 앞에 모아 한 줄에 셋씩, 나머지는 원래 차례
    cells.sort((a, b) => (spanOf(a[0]) === 2 ? 0 : 1) - (spanOf(b[0]) === 2 ? 0 : 1));
    const placed = [];
    let left = 6;
    for (const [label, value] of cells) {
        const span = spanOf(label);
        if (span > left) { placed[placed.length - 1].span += left; left = 6; }
        placed.push({ label, value, span });
        left -= span;
        if (!left) left = 6;
    }
    if (left < 6 && placed.length) placed[placed.length - 1].span += left;
    return { preset, placed };
}

function sealHtml(info, flags) {
    const { preset, placed } = sealCells(stampRows(info.stamp, info.data, flags), info.stamp);
    if (!preset && !placed.length) return '';
    const head = `<div class="pst-seal-head"><span class="pst-seal-word">PRESET STAMP</span>${preset ? `<b>${esc(preset)}</b>` : ''}</div>`;
    const cells = placed.map(c => `<div class="pst-cell" style="grid-column: span ${c.span}"><small>${esc(c.label)}</small><span>${esc(c.value)}</span></div>`).join('');
    return `<div class="pst-seal"><div class="pst-seal-in">${head}${cells ? `<div class="pst-cells">${cells}</div>` : ''}</div></div>`;
}
const section = (title, html) => (html ? `<div class="pst-sec">${esc(title)}</div>${html}` : '');

/** flags = 설정의 패널 쪽 켜고 끈 값(extension_settings.presetStamp.panel) */
function bodyHtml(info, flags, match) {
    if (!info.stamp && !info.data?.extra?.model) return '<p class="pst-note">이 답은 기록이 없어요. 프리셋 스탬프를 켠 뒤 받은 답부터 보여요.</p>';
    // 연결 프로필이나 프리셋까지 다르면 맞추기 줄을 도장 바로 아래에(토글만 다르면 토글 목록 위 원래 자리)
    const html = sealHtml(info, flags)
        + matchLine(match?.all ? match : null) + (match?.note ? `<p class="pst-note">${esc(match.note)}</p>` : '')
        + (flags.toggles ? toggleSection(info, match) : '')
        + section('번역', rowsHtml(translationRows(info.translation, flags)));
    return html || '<p class="pst-note">설정의 \u2018메시지에 보일 것\u2019에서 패널 칸을 켜 주세요.</p>';
}

// ── 창 틀
const HTML = `<div class="pst-top"><b class="pst-title"></b>
<button type="button" class="pst-close menu_button fa-solid fa-xmark" title="닫기" aria-label="닫기"></button></div>
<div class="pst-body"></div><span class="pst-rz" aria-hidden="true"></span>`;

/** 기억한 자리가 있으면 그 자리, 없으면 PC 는 오른쪽 위, 휴대폰은 누른 메시지 바로 아래(안 들어가면 화면 안으로 당김) */
function place() {
    if (!win) return;
    const s = savedPos();
    const narrow = bucket() === 'narrow';
    const w = s.w || SIZE.w;
    let h = s.h || Math.min(SIZE.h, Math.round(innerHeight * (narrow ? 0.62 : 1)) - (narrow ? 0 : 48));
    let left = s.left, top = s.top;
    if (left == null || top == null) {
        if (narrow) {
            left = (innerWidth - w) / 2;
            top = anchor ? anchor.bottom + 8 : (innerHeight - h) / 2;
            // 메시지 아래 자리가 넉넉하면(300px 넘게) 창을 그 자리에 맞춰 줄여 메시지를 가리지 않음. 모자라면 화면 안으로 당김(fit)
            const room = innerHeight - top - 8;
            if (!s.h && anchor && room >= 300 && room < h) h = room;
        } else {
            left = innerWidth - w - 24; top = 72;
        }
    }
    const r = fit(left, top, w, h, MIN);
    Object.assign(win.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.w}px`, height: `${r.h}px` });
}

function onPointerDown(e) {
    if (e.button !== 0) return;
    const rz = e.target.closest('.pst-rz');
    const top = e.target.closest('.pst-top');
    if (!rz && (!top || e.target.closest('button'))) return;
    e.preventDefault();
    const b = win.getBoundingClientRect();
    const at = (dx, dy) => (rz ? fit(b.left, b.top, b.width + dx, b.height + dy, MIN) : fit(b.left + dx, b.top + dy, b.width, b.height));
    const put = (r) => Object.assign(win.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.w}px`, height: `${r.h}px` });
    dragWith({ currentTarget: rz || top, clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId },
        (dx, dy) => put(at(dx, dy)),
        (dx, dy) => { const r = at(dx, dy); remember({ left: r.left, top: r.top, w: r.w, h: r.h }); });
}

function onKey(e) { if (e.key === 'Escape' && win?.contains(document.activeElement)) close(); }

function frame() {
    win.addEventListener('pointerdown', onPointerDown);
    win.querySelector('.pst-close').addEventListener('click', close);
    win.addEventListener('click', (e) => { if (e.target.closest('.pst-same')) onMatch?.(); });
    addEventListener('resize', place);
    document.addEventListener('keydown', onKey);
    place();
    return () => { removeEventListener('resize', place); document.removeEventListener('keydown', onKey); };
}

/** info = 프리셋 스탬프 속 파일의 answerInfo(id), flags = 패널에 보일 것, from = 누른 메시지(처음 뜰 자리),
 *  match = 지금 설정이 그 답 때와 다를 때 { text 다른 것, label 버튼 이름, run 그 답 때로 맞추기, all 프로필이나 프리셋도 다름, note 맞출 수 없는 까닭 }(같으면 null).
 *  창이 없으면 만들고, 있으면 내용만 바꿈(자리는 그대로) */
export function open(info, flags, from = null, match = null) {
    if (!info) return;
    onMatch = match?.run ?? null;
    if (!win) {
        anchor = from?.getBoundingClientRect?.() || null;
        win = document.createElement('div');
        win.id = 'preset-stamp-window';
        win.className = 'pst-win';
        win.setAttribute('role', 'dialog');
        win.setAttribute('aria-label', '프리셋 스탬프');
        win.innerHTML = HTML;
        document.body.append(win);
        offFrame = frame();
    }
    const sameAnswer = shownId === info.id;
    shownId = info.id;
    win.querySelector('.pst-title').textContent = info.title;
    const body = win.querySelector('.pst-body');
    const top = body.scrollTop;
    body.innerHTML = bodyHtml(info, flags, match);
    // 같은 답을 다시 그릴 때(스와이프 뒤 등)는 읽던 자리 그대로, 다른 답이면 맨 위부터
    body.scrollTop = sameAnswer ? top : 0;
}

/** 지금 창에 보이는 답 번호(없으면 null) */
export const shown = () => (win ? shownId : null);

export function close() {
    if (!win) return;
    offFrame?.(); offFrame = null;
    win.remove();
    win = null; shownId = null; onMatch = null;
}
