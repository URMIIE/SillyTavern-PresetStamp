// 채팅에 붙는 프리셋 스탬프 표시: 이름 줄의 '토글 | n개 바뀜'(이전 AI 답보다 바뀐 토글이 있을 때만)과 메시지 버튼(도장 아이콘).
// 둘 다 누르면 프리셋 스탬프 패널(view.js). 값은 속 파일의 answerInfo 로, 보일 줄은 설정의 패널 칸(settings().panel)으로.
// 한 답의 표시는 바로 앞 AI 답의 도장에 기대므로, 스와이프, 지우기처럼 앞 답이 바뀌는 일이 생기면 보이는 답을 모두 다시 그린다.
import { getCurrentLocale } from '../../../i18n.js';
import { changedCount } from './preset-stamp-info.js';
import * as view from './view.js';

const CHIP = 'pst-chip';
const BTN = 'pst_answer_info';
const FALLBACK_PAINT_MS = 1800;   // 속 파일이 '답 받음' 신호 없이 1.5초 뒤 찍는 도장까지 기다림

let core = null, observer = null, listeners = [], paintTimer = 0;
const ctx = () => SillyTavern.getContext();
const chipOn = () => core?.settings().chip !== false;
// 칸 글자: 실리태번 화면 언어가 영어면 영어, 아니면 한글
const chipLang = () => (getCurrentLocale().startsWith('en') ? 'en' : 'ko');
const chipWord = () => (chipLang() === 'en' ? 'Toggles' : '토글');

/** 값 칸 글: '3개 바뀜'(켠 것과 끈 것을 더한 수) */
const changeText = (n) => (chipLang() === 'en' ? `${n} changed` : `${n}개 바뀜`);

function paint(mesEl) {
    if (!mesEl || !core) return;
    const id = Number(mesEl.getAttribute('mesid'));
    mesEl.querySelector(`.${CHIP}`)?.remove();
    // 이름 줄 표시를 껐고 이 답 패널도 열려 있지 않으면 계산할 것이 없음
    if (!chipOn() && view.shown() !== id) return;
    const info = core.answerInfo(id);
    if (view.shown() === id) view.open(info, core.settings().panel);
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
    view.open(core.answerInfo(mes?.getAttribute('mesid')), core.settings().panel, mes);
}

function paintSoon(ms = 0) {
    clearTimeout(paintTimer);
    paintTimer = setTimeout(paintAll, ms);
}

/** c = createPresetStamp 가 돌려준 것 */
export function start(c) {
    core = c;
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
    core = null;
}
