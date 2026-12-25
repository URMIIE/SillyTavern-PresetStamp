// 채팅에 붙는 프리셋 스탬프 표시: 이름 줄의 '토글 | n개 바뀜'(이전 AI 답보다 바뀐 토글이 있을 때만)과 메시지 버튼(도장 아이콘).
// 둘 다 누르면 프리셋 스탬프 패널(view.js). 값은 속 파일의 answerInfo 로, 보일 줄은 설정의 패널 칸(settings().panel)으로.
// 한 답의 표시는 바로 앞 AI 답의 도장에 기대므로, 스와이프, 지우기처럼 앞 답이 바뀌는 일이 생기면 보이는 답을 모두 다시 그린다.
import { getCurrentLocale } from '../../../i18n.js';
import { changedCount, togglesToMatch } from './preset-stamp-info.js';
import * as view from './view.js';

const CHIP = 'pst-chip';
const BTN = 'pst_answer_info';
const FALLBACK_PAINT_MS = 1800;   // 속 파일이 '답 받음' 신호 없이 1.5초 뒤 찍는 도장까지 기다림

let core = null, observer = null, listeners = [], paintTimer = 0;
let toggles = null;   // 지금 토글, 연결 프로필, 프리셋을 읽고 바꾸는 쪽(index.js toggleHost)
const ctx = () => SillyTavern.getContext();
const chipOn = () => core?.settings().chip !== false;
// 칸 글자: 실리태번 화면 언어가 영어면 영어, 아니면 한글
const chipLang = () => (getCurrentLocale().startsWith('en') ? 'en' : 'ko');
const chipWord = () => (chipLang() === 'en' ? 'Toggles' : '토글');

/** 값 칸 글: '3개 바뀜'(켠 것과 끈 것을 더한 수) */
const changeText = (n) => (chipLang() === 'en' ? `${n} changed` : `${n}개 바뀜`);

/** 지금 토글 가운데 그 답 때와 다른 것. 그 답과 지금 프리셋이 다르면 토글 목록이 달라 맞출 수 없어 빈 목록 */
function matchList(info) {
    const then = info?.stamp?.toggles;
    if (!toggles || !Array.isArray(then)) return [];
    if ((info.stamp.preset ?? null) !== toggles.preset()) return [];
    return togglesToMatch(then, toggles.now());
}
/**
 * 그 답 때와 지금이 다른 연결 프로필, 프리셋(이름으로 견줌). 채팅 완성이 아니면 견주지 않음
 * profile, preset = 바꿀 이름(같거나 지금 목록에 없으면 ''), gone = 목록에 없어 맞출 수 없는 것의 글
 */
function settingsDiff(info) {
    const stamp = info?.stamp;
    if (!toggles || !stamp || toggles.now() === null) return { profile: '', preset: '', gone: [] };
    const gone = [];
    const pick = (then, now, has, word) => {
        if (!then || then === now) return '';
        if (has(then)) return then;
        gone.push(`${word}(${then})`);
        return '';
    };
    const profile = pick(stamp.profile, toggles.profile(), toggles.hasProfile, '연결 프로필');
    const preset = pick(stamp.preset, toggles.preset(), toggles.hasPreset, '프리셋');
    return { profile, preset, gone };
}
let matching = false;   // 맞추는 중(연결 프로필을 바꾸는 데 몇 초 걸려 그동안 다시 누르지 못하게)
/** 연결 프로필, 프리셋, 토글을 그 답 때로. 알림을 누르면 바꾸기 전으로 */
async function matchAll(id) {
    if (matching || !toggles) return;
    if (toggles.busy()) { toastr.info('답을 받는 중에는 바꿀 수 없어요.'); return; }
    const info = core.answerInfo(id);
    const diff = settingsDiff(info);
    if (!diff.profile && !diff.preset) return;
    matching = true;
    const host = toggles;
    // 프리셋을 바꾸면 저장하지 않은 토글이 프리셋 파일의 값으로 돌아가므로, 되돌릴 때 쓰려고 바꾸기 전 프로필, 프리셋, 토글을 적어 둠
    const before = { profile: host.profile(), preset: host.preset(), toggles: host.now() };
    const done = [];
    let back = [];
    try {
        if (diff.profile && await host.useProfile(diff.profile)) done.push('연결 프로필');
        const want = info.stamp.preset;
        if (want && host.preset() !== want && host.hasPreset(want) && await host.usePreset(want)) done.push('프리셋');
        if (want && host.preset() === want && Array.isArray(info.stamp.toggles)) {
            const list = togglesToMatch(info.stamp.toggles, host.now());
            const changed = host.apply(list);
            if (changed) { done.push(`토글 ${changed}개`); back = list.map(([tid, name, v]) => [tid, name, v ? 0 : 1]); }
        }
    } catch (err) { console.warn('[Preset Stamp]', err); }
    matching = false;
    paintAll();
    if (!done.length) { toastr.warning('이 답의 설정으로 바꾸지 못했어요.', '프리셋 스탬프'); return; }
    toastr.success(`이 답과 같게 바꿨어요: ${done.join(', ')}<br><b><u>되돌리기</u></b>`, '프리셋 스탬프', {
        escapeHtml: false, timeOut: 10000, extendedTimeOut: 5000,
        onclick: async () => {
            if (matching || toggles !== host) return;
            if (host.busy()) { toastr.info('답을 받는 중에는 바꿀 수 없어요.'); return; }
            matching = true;
            try {
                if (back.length && host.preset() === info.stamp.preset) host.apply(back);
                if (before.profile && host.profile() !== before.profile) await host.useProfile(before.profile);
                if (before.preset && host.preset() !== before.preset) await host.usePreset(before.preset);
                // 바꾸기 전 프리셋으로 돌아왔으면 그때 켜고 끈 토글(저장하지 않은 것 포함)도 그대로
                if (host.preset() === before.preset && Array.isArray(before.toggles)) host.apply(togglesToMatch(before.toggles, host.now()));
                // 연결 프로필을 고르지 않은 상태로는 돌아갈 길이 없음('없음'을 골라도 연결은 그대로)
                const stuck = !before.profile && host.profile();
                if (stuck) toastr.warning('연결 프로필은 되돌리지 못했어요. 직접 골라 주세요.', '프리셋 스탬프');
                else toastr.success('되돌렸어요.');
            } catch (err) { console.warn('[Preset Stamp]', err); toastr.warning('되돌리지 못한 것이 있어요. 연결 프로필과 프리셋을 직접 골라 주세요.', '프리셋 스탬프'); }
            matching = false;
            paintAll();
        },
    });
}

/** 패널의 맞추기 줄에 쓸 값. 연결 프로필이나 프리셋이 다르면 '같은 설정으로', 토글만 다르면 '같은 토글로'. 다른 것이 없으면 null(맞출 수 없는 까닭만 있으면 note 만) */
function matchOf(info) {
    const diff = settingsDiff(info);
    const note = diff.gone.length ? `지금 목록에 없어서 맞출 수 없어요: ${diff.gone.join(', ')}` : '';
    if (diff.profile || diff.preset) {
        const parts = [diff.profile && '연결 프로필', diff.preset && '프리셋'].filter(Boolean);
        const count = diff.preset ? 0 : matchList(info).length;
        if (count) parts.push(`토글 ${count}개`);
        return { all: true, text: `지금과 달라요: ${parts.join(', ')}`, label: '같은 설정으로', run: () => matchAll(info.id), note };
    }
    const count = matchList(info).length;
    if (!count) return note ? { all: true, text: '', label: '', run: null, note } : null;
    const text = `지금 토글과 ${count}개 달라요`;
    const run = () => {
        // 창을 연 뒤 토글을 손으로 바꿨을 수 있어 누른 순간 다시 견줌
        const list = matchList(core.answerInfo(info.id));
        const preset = toggles.preset();
        const changed = toggles.apply(list);
        paintAll();
        if (!changed) return;
        // 알림을 누르면 바꾸기 전 값으로(바꾼 토글만 뒤집음). 그새 프리셋을 바꿨으면 토글 목록이 달라 되돌리지 않음
        const back = list.map(([id, name, want]) => [id, name, want ? 0 : 1]);
        toastr.success(`토글 ${changed}개를 이 답과 같게 바꿨어요.<br><b><u>되돌리기</u></b>`, '프리셋 스탬프', {
            escapeHtml: false, timeOut: 8000, extendedTimeOut: 3000,
            onclick: () => {
                if (!toggles || toggles.preset() !== preset) { toastr.info('프리셋이 바뀌어서 되돌릴 수 없어요.'); return; }
                if (toggles.apply(back)) toastr.success('되돌렸어요.');
                paintAll();
            },
        });
    };
    return { text, label: '같은 토글로', run, note };
}
let shownMatch = '';   // 열린 패널의 맞추기 줄에 적힌 글
const matchKey = (match) => (match ? `${match.text}|${match.note}` : '');
function openPanel(info, from = null) {
    const match = matchOf(info);
    shownMatch = matchKey(match);
    view.open(info, core.settings().panel, from, match);
}
// 패널을 열어 둔 채 프롬프트 토글, 프리셋, 연결 프로필을 바꾸면 그 줄이 옛 값으로 남았음: 설정이 저장될 때 다시 견줘 달라졌을 때만 다시 그림
function onSettingsSaved() {
    const id = view.shown();
    if (id == null || !core) return;
    const info = core.answerInfo(id);
    if (info && !matching && matchKey(matchOf(info)) !== shownMatch) openPanel(info);
}

function paint(mesEl) {
    if (!mesEl || !core) return;
    const id = Number(mesEl.getAttribute('mesid'));
    mesEl.querySelector(`.${CHIP}`)?.remove();
    // 이름 줄 표시를 껐고 이 답 패널도 열려 있지 않으면 계산할 것이 없음
    if (!chipOn() && view.shown() !== id) return;
    const info = core.answerInfo(id);
    if (view.shown() === id) openPanel(info);
    if (!chipOn()) return;
    const n = changedCount(info?.diff);
    if (!n) return;
    const chip = document.createElement('span');
    chip.className = `${CHIP} interactable`;
    chip.tabIndex = 0;
    chip.title = '프리셋 스탬프 패널 열기';
    // 도장처럼 두 칸: 앞은 '토글', 뒤는 바뀐 수. 읽는 글은 한 줄로(aria-label)
    const word = document.createElement('span'), value = document.createElement('span');
    word.textContent = chipWord(); value.textContent = changeText(n);
    chip.append(word, value);
    chip.setAttribute('aria-label', `${word.textContent} ${value.textContent}`);
    // 자리: 시간 뒤(모델 아이콘이 있으면 그 뒤), 시간이 없으면 이름 뒤
    (mesEl.querySelector('.ch_name .timestamp + .timestamp-icon') || mesEl.querySelector('.ch_name .timestamp') || mesEl.querySelector('.ch_name .name_text'))?.after(chip);
}
// 새로 붙은 메시지는 모았다가 한 프레임에 한 번. 채팅을 열 때 하나씩 붙는 것과 뒤따르는 paintAll 이 같은 메시지를 두 번 그리지 않게, paintAll 이 모아 둔 것을 비움
let pending = new Set(), pendingFrame = 0;
function paintAll() {
    pending.clear(); cancelAnimationFrame(pendingFrame); pendingFrame = 0;
    document.querySelectorAll('#chat > .mes').forEach(paint);
}
function paintLater(mesEl) {
    pending.add(mesEl);
    pendingFrame ||= requestAnimationFrame(() => { pendingFrame = 0; const list = [...pending]; pending.clear(); list.forEach(m => m.isConnected && paint(m)); });
}
const paintId = (id) => paint(document.querySelector(`#chat > .mes[mesid="${id}"]`));

// 메시지 버튼은 메시지 틀(#message_template)에 넣어 두면 새로 그리는 메시지마다 따라온다. 이미 그려진 메시지엔 직접. 사람 메시지에서는 CSS 로 숨김
function addButtons() {
    for (const extra of document.querySelectorAll('#message_template .extraMesButtons, #chat .mes .extraMesButtons')) {
        if (extra.querySelector(`.${BTN}`)) continue;
        const b = document.createElement('div');
        b.className = `mes_button ${BTN} fa-solid fa-stamp interactable`;
        b.title = '프리셋 스탬프';
        b.tabIndex = 0;
        extra.prepend(b);
    }
}

function onChatClick(e) {
    const hit = e.target.closest?.(`.${CHIP}, .${BTN}`);
    if (!hit) return;
    e.preventDefault(); e.stopPropagation();
    const mes = hit.closest('.mes');
    openPanel(core.answerInfo(mes?.getAttribute('mesid')), mes);
}

function paintSoon(ms = 0) {
    clearTimeout(paintTimer);
    paintTimer = setTimeout(paintAll, ms);
}

/** c = createPresetStamp 가 돌려준 것, t = 지금 설정을 읽고 바꾸는 쪽(index.js toggleHost) */
export function start(c, t = null) {
    core = c; toggles = t;
    const { eventSource, eventTypes } = ctx();
    const listen = (ev, fn) => { if (!ev) return; eventSource.on(ev, fn); listeners.push([ev, fn]); };
    listen(eventTypes.CHARACTER_MESSAGE_RENDERED, (id) => { paintId(id); paintId(Number(id) + 1); });
    listen(eventTypes.MESSAGE_UPDATED, paintId);
    listen(eventTypes.MESSAGE_SWIPED, () => paintSoon());
    // 지우면 번호가 당겨져 창의 번호가 다른 답을 가리키거나 지운 답이 남으므로 창을 닫음
    listen(eventTypes.MESSAGE_DELETED, () => { view.close(); paintSoon(); });
    listen(eventTypes.GENERATION_ENDED, () => paintSoon(FALLBACK_PAINT_MS));
    listen(eventTypes.GENERATION_STOPPED, () => paintSoon(FALLBACK_PAINT_MS));
    listen(eventTypes.CHAT_CHANGED, () => { view.close(); addButtons(); paintSoon(); });
    listen(eventTypes.SETTINGS_UPDATED, onSettingsSaved);
    const chat = document.getElementById('chat');
    chat?.addEventListener('click', onChatClick, true);
    // 옛 메시지를 더 불러오면(위로 스크롤) 새로 붙은 메시지에도
    observer = new MutationObserver((records) => {
        for (const r of records) r.addedNodes.forEach(n => { if (n.nodeType === 1 && n.classList.contains('mes')) paintLater(n); });
    });
    if (chat) observer.observe(chat, { childList: true });
    addButtons();
    paintAll();
}

/** 이름 줄 표시를 켜고 끈 뒤 */
export const repaint = () => paintAll();

export function stop() {
    const { eventSource } = ctx();
    for (const [ev, fn] of listeners) eventSource.removeListener?.(ev, fn);
    listeners = [];
    clearTimeout(paintTimer);
    cancelAnimationFrame(pendingFrame); pendingFrame = 0; pending.clear();
    observer?.disconnect(); observer = null;
    document.getElementById('chat')?.removeEventListener('click', onChatClick, true);
    document.querySelectorAll(`.${CHIP}, .${BTN}`).forEach(x => x.remove());
    view.close();
    core = null; toggles = null;
}
