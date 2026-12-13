// 프리셋 스탬프의 속: 답(스와이프)마다 어떤 모델 · 프리셋으로 만들었는지 그 메시지에 도장처럼 적어 두고, AI 메시지의 캐릭터 이름을 누르면 알림으로 보여 줌.
// 이 파일은 따로 깔아 쓰는 확장과 묶음 안의 기능이 글자 하나까지 같은 것을 쓴다(한쪽만 고치면 어긋나므로 고친 뒤 다른 쪽에 그대로 복사).
//   그래서 실리태번 모듈을 직접 불러오지 않는다(폴더 깊이가 달라 경로가 다르다): 쓰는 쪽이 createPresetStamp 에 넘겨준다. 설정 칸 · 켜고 끄기는 쓰는 쪽 몫.
// 기록: message.extra.preset_stamp 와 swipe_info[n].extra.preset_stamp (실리태번이 스와이프를 오갈 때 extra 를 같이 옮김)
//   { model, api, preset, profile?, endpoint?, context?, instruct?, sysprompt?, toggles_key?, reasoning?, at, via }
//   toggles_key: 채팅 완성일 때 프롬프트 매니저의 토글 목록 [[identifier, 이름, 1 | 0], …] 의 열쇠. 목록은 chat_metadata.preset_stamp_toggles[열쇠] 에 한 번만
//     (토글이 수백 개인 프리셋은 목록이 한 판에 20KB 가까이 되어, 같은 상태가 이어지는 답들이 목록 하나를 같이 씀). reasoning: 그때 추론 세기(reasoning_effort)
//     찍기 전 대기 도장(pendingGen 등)은 목록을 toggles 로 들고 있다가 메시지에 붙일 때 열쇠로 바꿈
//   via: 'gen' 생성 시작 때 · 'cut' /cut → /sendas 로 옮긴 답(원래 도장 이어받음) · 'quiet' /gen → /sendas
// 스와이프 · 이어 쓰기가 오류로 끊겨 '답 받음' 신호가 없을 때도 생성이 끝난 뒤 찍음, 새 스와이프는 물려받은 도장을 뗌
// 생성 중에 채팅을 옮겨 답이 나중에(다른 확장이 대신 받아) 붙어도, 채팅마다 기억한 시작 도장을 생성 시각으로 짝지어 찍음
// 메시지를 지우면 도장도 같이 사라지고, 분기 채팅에도 따라감. 토글 목록 표만은 남으므로 채팅을 열 때 안 쓰는 목록을 치움(sweepSoon).
// 번역 정보: 번역을 마치면 나는 신호에 번역 모델이 실려 있으면 그 판에 따로 적어 둠 — extra.preset_stamp_translation { model, api?, profile?, prompt?, at }
//   생성 도장과는 다른 칸이라 위의 도장 규칙(이어받기 · 떼기)과 얽히지 않음. 번역문(extra.display_text)이 붙어 있는 판에서만 보임
// 보일 것은 extension_settings.presetStamp.show(이름을 누르면 뜨는 알림)와 .panel(묶음 안 기능의 프리셋 스탬프 패널), 줄 이름은 SHOW_ROWS 하나

import { readToggles, togglesLine, toggleDiff, previousStamp, registerToggles, sweepToggles, stampRows, translationRows } from './preset-stamp-info.js';

/** 채팅 밖에 둔 답(보관한 답 등)을 보여 달라는 신호: detail = { message, swipe: 그 판 번호 } */
export const SAVED_STAMP_EVENT = 'preset-stamp:show-saved';
/** 켜져 있는 동안 body 에 붙는 이름: 다른 화면이 답 이름을 누를 수 있게 그릴지 여기서 앎 */
export const STAMP_ON_CLASS = 'preset-stamp-on';

/** 보일 정보의 칸 이름과 화면 글(설정 칸을 그릴 때 씀) */
export const SHOW_ROWS = [
    ['model', '모델'], ['api', '연결 종류 (openai, vertexai 등)'], ['profile', '연결 프로필'], ['endpoint', '엔드포인트 (커스텀 연결, 켠 뒤에 받은 답부터)'],
    ['preset', '프리셋'], ['templates', '텍스트 완성 템플릿 (컨텍스트, 지시, 시스템 프롬프트)'], ['time', '생성 시작 시각'],
    ['duration', '걸린 시간'], ['tokens', '토큰 수'], ['reasoning', '추론 세기'], ['reasoning_time', '추론 시간'],
    ['toggles', '토글 (켜진 수와 이전 답에서 바뀐 것)'], ['translation', '번역 모델'],
];

/**
 * @param {object} host 실리태번 쪽 도구
 * @param {() => string} host.getGeneratingModel  @param {() => string} host.getGeneratingApi  @param {() => string} host.mainApi 지금 연결 종류(main_api)
 * @param {() => void} host.saveChatDebounced  @param {object} host.extensionSettings  @param {object} host.powerUser
 * @param {(err: unknown) => void} host.warn 오류를 콘솔에 적는 함수
 * @param {() => object | null} [host.getPromptManager] 채팅 완성의 프롬프트 매니저(토글을 읽음). 없으면 토글을 적지 않음
 * @returns {{ settings: () => object, showStamp: (messageId: number | string) => void, answerInfo: (messageId: number | string) => object | null, attach: () => void, detach: () => void }}
 */
export function createPresetStamp(host) {
    const { getGeneratingModel, getGeneratingApi, mainApi, saveChatDebounced, extensionSettings, powerUser, warn, getPromptManager } = host;

    const MODULE = 'presetStamp';
    const KEY = 'preset_stamp';
    const TRANSLATION_KEY = 'preset_stamp_translation';
    const TOGGLES_TABLE = 'preset_stamp_toggles';   // chat_metadata 의 토글 목록 표
    const TRANSLATED_EVENT = 'EXTENSION_LLM_TRANSLATE_DONE';   // 번역을 마치면 나는 신호
    // 알림에 보일 것 (설정에서 켜고 끔)
    const SHOW_DEFAULTS = Object.freeze({ model: true, api: false, profile: true, endpoint: false, preset: true, templates: true, time: false, duration: false, tokens: false, reasoning: false, reasoning_time: false, toggles: true, translation: true });
    // 패널은 자세히 보는 곳이라 처음부터 거의 다 켬. 모델은 연결 프로필로 대신(프로필 없이 받은 답은 모델이 나옴)
    const PANEL_DEFAULTS = Object.freeze({ model: false, api: false, profile: true, endpoint: true, preset: true, templates: true, time: false, duration: true, tokens: true, reasoning: true, reasoning_time: true, toggles: true, translation: true });
    const FALLBACK_DELAY_MS = 1500;        // 생성이 끝난 뒤 '답 받음' 신호가 없었는지 확인할 때까지
    const QUIET_TTL_MS = 10 * 60 * 1000;   // /gen 이 오래 걸려도 뒤따르는 /sendas 가 받을 수 있게
    const REMOVED_TTL_MS = 60 * 1000;      // /cut 바로 뒤 /sendas 만 짝지음
    const LATE_TTL_MS = 30 * 60 * 1000;    // 채팅을 옮긴 뒤 늦게 붙는 답을 기다리는 시간
    const LATE_MATCH_MS = 5 * 60 * 1000;   // 늦게 붙은 답의 생성 시작 시각이 이 도장 시작에서 이만큼 안이면 같은 생성
    const SWEEP_DELAY_MS = 3000;           // 채팅을 연 뒤 이만큼 지나 안 쓰는 토글 목록을 치움(여는 동안의 다른 일과 겹치지 않게)
    const REAPPLY_MS = 5000;               // /sendas at= 처럼 신호 뒤 채팅을 다시 읽으면 그 안에 도장을 다시 붙임
    const SLASH_MODEL = 'slash command';   // 실리태번이 /sendas 메시지에 적는 모델 이름
    const ctx = () => SillyTavern.getContext();

    let pendingGen = null;    // 보통 생성이 시작될 때 찍어 둔 도장 { stamp, type, at, before }
    let pendingQuiet = null;  // quiet 생성(/gen)이 시작될 때 찍어 둔 도장 { stamp, at }
    let snapshot = [];        // 메시지 목록 사본(참조만) — /cut 으로 지워진 메시지를 알아내려고
    let removed = [];         // 최근 지워진 AI 메시지 { msg, at }
    const lateByChat = new Map();   // 채팅 id → 그 채팅에서 시작한 생성 도장들 [{ stamp, at }] (채팅을 옮겨도 남김)
    let sweepTimer = 0;
    let reapply = null;       // 방금 찍은 /sendas 메시지 { send_date, mes, stamp, at } — 채팅을 다시 읽으면 다시 붙임

    function settings() {
        if (!extensionSettings[MODULE] || typeof extensionSettings[MODULE] !== 'object') extensionSettings[MODULE] = {};
        const s = extensionSettings[MODULE];
        for (const [part, defaults] of [['show', SHOW_DEFAULTS], ['panel', PANEL_DEFAULTS]]) {
            if (!s[part] || typeof s[part] !== 'object') s[part] = {};
            for (const [k, v] of Object.entries(defaults)) if (typeof s[part][k] !== 'boolean') s[part][k] = v;
        }
        return s;
    }

    const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ---------------- 도장 만들기 ----------------

    function profileName() {
        const cm = extensionSettings.connectionManager;
        const id = cm?.selectedProfile;
        return id ? (cm.profiles?.find(p => p.id === id)?.name || null) : null;
    }

    /** 커스텀 연결의 사이트 이름만(주소에 든 아이디 · 키 · 뒤 경로는 버림). 커스텀 연결이 아니거나 못 읽는 주소면 '' */
    function customHost() {
        const settings = ctx().chatCompletionSettings;
        if (mainApi() !== 'openai' || settings?.chat_completion_source !== 'custom') return '';
        const url = String(settings.custom_url ?? '').trim();
        try { return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `http://${url}`).host; } catch { return ''; }
    }

    /** 지금 설정으로 도장 하나 */
    function makeStamp(via) {
        const stamp = { model: '', api: '', preset: null, at: Date.now(), via };
        try { stamp.model = getGeneratingModel() || ''; } catch { /* 연결 전 */ }
        try { stamp.api = getGeneratingApi() || ''; } catch { /* 연결 전 */ }
        try { stamp.preset = ctx().getPresetManager()?.getSelectedPresetName() || null; } catch { /* 프리셋 칸 없음 */ }
        const profile = profileName();
        if (profile) stamp.profile = profile;
        const endpoint = settings().show.endpoint ? customHost() : '';
        if (endpoint) stamp.endpoint = endpoint;
        if (mainApi() === 'openai') addChatCompletion(stamp);
        if (mainApi() === 'textgenerationwebui') {
            stamp.context = powerUser.context?.preset || null;
            stamp.instruct = powerUser.instruct?.enabled ? (powerUser.instruct.preset || null) : false;
            stamp.sysprompt = powerUser.sysprompt?.enabled ? (powerUser.sysprompt.name || null) : false;
        }
        return stamp;
    }

    /** 채팅 완성만 있는 것: 프롬프트 토글과 추론 세기 */
    function addChatCompletion(stamp) {
        try {
            const pm = getPromptManager?.();
            if (pm?.activeCharacter) stamp.toggles = readToggles(pm.getPromptOrderForCharacter(pm.activeCharacter), (id) => pm.getPromptById(id));
        } catch (err) { warn(err); }
        const effort = ctx().chatCompletionSettings?.reasoning_effort;
        if (effort) stamp.reasoning = String(effort);
    }

    /** 지금 보이는 판(스와이프)의 데이터 */
    function activeData(message) {
        const info = Array.isArray(message.swipe_info) ? message.swipe_info[message.swipe_id ?? 0] : null;
        return info?.extra ? info : message;
    }

    /** 생성 시작 시각(ms) — 없으면 0 */
    function startedAt(message) {
        const t = message?.gen_started ? new Date(message.gen_started).getTime() : 0;
        return Number.isFinite(t) ? t : 0;
    }

    /** 메시지에 적을 꼴: 토글 목록은 채팅 정보의 표에 두고 열쇠만 */
    function storable(stamp) {
        if (!Array.isArray(stamp?.toggles)) return stamp;
        const meta = ctx().chatMetadata;
        if (!meta) return stamp;
        const { toggles, ...rest } = stamp;
        if (!meta[TOGGLES_TABLE] || typeof meta[TOGGLES_TABLE] !== 'object') meta[TOGGLES_TABLE] = {};
        return { ...rest, toggles_key: registerToggles(meta[TOGGLES_TABLE], toggles) };
    }

    /** 도장의 토글 목록(열쇠로 찾음). 없으면 null */
    function togglesOf(stamp) {
        if (Array.isArray(stamp?.toggles)) return stamp.toggles;
        const list = stamp?.toggles_key ? ctx().chatMetadata?.[TOGGLES_TABLE]?.[stamp.toggles_key] : null;
        return Array.isArray(list) ? list : null;
    }

    /** 읽는 쪽에 줄 도장: 토글 목록을 풀어 둔 사본 */
    function withToggles(stamp) {
        const toggles = togglesOf(stamp);
        return stamp && toggles ? { ...stamp, toggles } : stamp;
    }

    /** 메시지와 지금 스와이프 둘 다에 도장 */
    function putStamp(message, raw) {
        const stamp = storable(raw);
        message.extra = message.extra || {};
        message.extra[KEY] = stamp;
        const info = Array.isArray(message.swipe_info) ? message.swipe_info[message.swipe_id ?? 0] : null;
        if (info) {
            info.extra = info.extra || {};
            info.extra[KEY] = structuredClone(stamp);
        }
    }

    /** 예전 프리셋 기록 확장이 남긴 chat_metadata.presetsBySwipeKey 를 읽기만 함 */
    function legacyStamp(data) {
        const store = ctx().chatMetadata?.presetsBySwipeKey;
        if (!store || typeof store !== 'object' || !data?.send_date) return null;
        const model = data.extra?.model || '';
        const key = `${String(data.send_date).replace(/\s+/g, '').toLowerCase()}_model_${(model || 'unknown').toLowerCase()}`;
        const v = store[key];
        if (!v) return null;
        if (typeof v === 'string') return { model, api: data.extra?.api || '', preset: v, via: 'legacy' };
        if (typeof v !== 'object') return null;
        const stamp = { model: v.forcedModel || model, api: data.extra?.api || '', preset: v.genPreset || null, via: 'legacy' };
        if ('ctxTpl' in v) stamp.context = v.ctxTpl;
        if ('insTpl' in v) stamp.instruct = v.insTpl;
        if ('sysPpt' in v) stamp.sysprompt = v.sysPpt;
        return stamp;
    }

    /** 그 판의 도장: 우리 도장 → 예전 기록 → 없음 */
    function stampOf(data) {
        return data?.extra?.[KEY] || legacyStamp(data) || null;
    }

    // ---------------- 번역 정보 ----------------

    /** '번역 끝' 신호에 번역 모델이 실려 있으면 그 답(지금 스와이프)에 적음. 실려 있지 않으면(저장해 둔 번역을 다시 붙인 경우 등) 아무것도 안 함 */
    function onTranslated(detail) {
        const info = detail?.translator, message = ctx().chat?.[Number(detail?.messageId)];
        if (!message || message.is_user || !info || typeof info.model !== 'string' || !info.model) return;
        const record = { model: info.model, at: Date.now() };
        if (info.api) record.api = String(info.api);
        if (info.profile) record.profile = String(info.profile);
        if (info.prompt) record.prompt = String(info.prompt);
        message.extra = message.extra || {};
        message.extra[TRANSLATION_KEY] = record;
        const swipe = Array.isArray(message.swipe_info) ? message.swipe_info[message.swipe_id ?? 0] : null;
        if (swipe) { swipe.extra = swipe.extra || {}; swipe.extra[TRANSLATION_KEY] = { ...record }; }
        saveChatDebounced();
    }

    /** 그 답의 번역 정보 — 번역문이 붙어 있을 때만(번역을 지웠거나 새로 만든 스와이프에 딸려 온 옛 기록은 보이지 않게) */
    function translationOf(message) {
        return message?.extra?.display_text ? message.extra[TRANSLATION_KEY] || null : null;
    }

    // ---------------- /cut → /sendas 짝 찾기 ----------------

    function remember() {
        snapshot = ctx().chat?.slice() ?? [];
    }

    function onDeleted() {
        const chat = ctx().chat ?? [];
        const alive = new Set(chat);
        const now = Date.now();
        for (const m of snapshot) {
            if (m && !alive.has(m) && !m.is_user && !m.is_system) removed.push({ msg: m, at: now });
        }
        removed = removed.filter(r => now - r.at < REMOVED_TTL_MS).slice(-10);
        snapshot = chat.slice();
    }

    /** 새 글 안에 방금 지운 메시지 글이 그대로 들어 있으면 그 메시지 ('디테일' 같은 QR) */
    function takeCutSource(text) {
        const squash = (t) => String(t ?? '').replace(/\s+/g, '');
        const body = squash(text);
        const now = Date.now();
        for (let i = removed.length - 1; i >= 0; i--) {
            const { msg, at } = removed[i];
            if (now - at >= REMOVED_TTL_MS) continue;
            const old = squash(msg.mes);
            if (old.length >= 20 && body.includes(old)) {
                removed.splice(i, 1);
                return msg;
            }
        }
        return null;
    }

    // ---------------- 채팅을 옮긴 뒤 늦게 붙는 답 ----------------

    function chatId() {
        try { return ctx().getCurrentChatId() || null; } catch { return null; }
    }

    function rememberLate(stamp) {
        const id = chatId();
        if (!id) return;
        const now = Date.now();
        const list = (lateByChat.get(id) || []).filter(e => now - e.at < LATE_TTL_MS);
        list.push({ stamp, at: stamp.at });
        lateByChat.set(id, list.slice(-5));
    }

    /** 이 메시지(지금 판)의 생성 시작 시각과 맞는 이 채팅의 시작 도장을 꺼냄 */
    function takeLate(message) {
        const id = chatId();
        const list = id && lateByChat.get(id);
        if (!list?.length) return null;
        const t = startedAt(activeData(message)) || startedAt(message);
        if (!t) return null;
        let best = -1;
        for (let i = 0; i < list.length; i++) {
            const d = t - list[i].at;
            if (d >= -60 * 1000 && d <= LATE_MATCH_MS && (best < 0 || Math.abs(d) < Math.abs(t - list[best].at))) best = i;
        }
        if (best < 0) return null;
        const [entry] = list.splice(best, 1);
        return entry.stamp;
    }

    function dropLate(stamp) {
        const id = chatId();
        const list = id && lateByChat.get(id);
        if (!list) return;
        const i = list.findIndex(e => e.stamp === stamp);
        if (i >= 0) list.splice(i, 1);
    }

    // ---------------- 이벤트 ----------------

    function onGenerationStarted(type, _options, dryRun) {
        if (dryRun) return;
        if (type === 'quiet') {
            pendingQuiet = { stamp: makeStamp('quiet'), at: Date.now() };
        } else if (type !== 'impersonate') {
            const last = ctx().chat?.at(-1);
            pendingGen = { stamp: makeStamp('gen'), type, at: Date.now(), before: startedAt(last) };
            rememberLate(pendingGen.stamp);
            pendingQuiet = null;   // 보통 생성이 시작되면 앞선 /gen 흐름은 끝난 것
        }
    }

    /** 새 스와이프를 만들기 시작할 때: 실리태번이 새 스와이프에 앞 스와이프의 extra 를 물려주므로 그 도장을 뗌 */
    function onSwiped(messageId) {
        const message = ctx().chat?.[Number(messageId)];
        if (!message?.extra?.[KEY] || message.is_user) return;
        const id = message.swipe_id ?? 0;
        if (Array.isArray(message.swipe_info) && !message.swipe_info[id]) delete message.extra[KEY];
    }

    /**
     * 생성이 끝났는데 '답 받음' 신호가 없었으면(스와이프 · 이어 쓰기가 도중에 오류로 끊긴 경우 실리태번이 안 보냄)
     * 이번 생성으로 글이 생긴 마지막 답에 도장을 찍음
     */
    function onGenerationDone() {
        const pending = pendingGen;
        if (!pending) return;
        setTimeout(() => {
            if (pendingGen !== pending) return; // 그새 '답 받음'에서 찍었거나 새 생성이 시작됨
            pendingGen = null;
            const message = ctx().chat?.at(-1);
            if (!message || message.is_user || message.is_system) return;
            if (activeData(message).extra?.[KEY] && pending.type === 'continue') return;
            const t = startedAt(message);
            // 이번 생성으로 바뀐 답만 (앞 답보다 늦게, 이번 생성 시작 즈음에 시작한 것)
            if (!t || t <= pending.before || t < pending.at - 60 * 1000) return;
            putStamp(message, pending.stamp);
            dropLate(pending.stamp);
            saveChatDebounced();
        }, FALLBACK_DELAY_MS);
    }

    /** 실리태번 자체 기록(시간 글자에 마우스를 올리면 보이는 모델)을 그 답과 지금 스와이프 둘 다에서 원래 모델로 */
    function restoreModel(message, model, api) {
        for (const target of new Set([message, activeData(message)])) {
            target.extra = target.extra || {};
            target.extra.model = model;
            if (api) target.extra.api = api;
        }
    }

    /** /sendas 등으로 들어온 답: 방금 잘라 낸 답을 다시 넣은 것이면 그 도장을 이어받고, /gen 뒤에 온 것이면 그때 찍어 둔 도장을 씀 */
    function onCommandMessage(message) {
        // 잘라 낸 답의 짝부터 찾음(다른 확장이 먼저 모델을 고쳐 놓았을 수도 있어서). 짝이 없으면 실리태번이 모델을 'slash command' 로 적은 메시지만
        const source = takeCutSource(message.mes);
        if (!source && message.extra?.model !== SLASH_MODEL && !message.extra?.via_quick_reply) return;
        let stamp = null;
        if (source) {
            const data = activeData(source);
            const old = stampOf(data);
            stamp = old ? { ...structuredClone(old), via: 'cut' }
                : (data.extra?.model && data.extra.model !== SLASH_MODEL ? { model: data.extra.model, api: data.extra.api || '', preset: null, via: 'cut' } : null);
        } else if (pendingQuiet && Date.now() - pendingQuiet.at < QUIET_TTL_MS) {
            stamp = pendingQuiet.stamp;
            pendingQuiet = null;
        }
        if (!stamp) return;
        putStamp(message, stamp);
        reapply = { send_date: message.send_date, mes: message.mes, stamp, model: source ? stamp.model : null, api: source ? stamp.api : null, at: Date.now() };
        // 잘라 다시 넣은 답이면 실리태번 자체 기록도 원래 모델로. /gen 짝은 시간으로만 맞춘 것이라 건드리지 않음
        if (source && stamp.model && stamp.model !== SLASH_MODEL) restoreModel(message, stamp.model, stamp.api);
        saveChatDebounced();
    }

    /** quiet 생성이 채팅에 답으로 들어온 경우(quietToLoud) */
    function onQuietMessage(message) {
        if (!pendingQuiet) return;
        const stamp = { ...pendingQuiet.stamp, via: 'gen' };
        pendingQuiet = null;
        putStamp(message, stamp);
    }

    /** 보통 생성 · 스와이프 · 이어 쓰기로 온 답 */
    function onGeneratedMessage(message, type) {
        pendingQuiet = null;   // 생성한 답이 왔으면 앞선 /gen 흐름은 끝난 것
        const pending = pendingGen;
        pendingGen = null;
        // 생성 중에 채팅을 옮겨 대기 도장이 없으면: 이 채팅에서 시작한 생성 중 시각이 맞는 것
        const stamp = pending ? pending.stamp : takeLate(message);
        if (!stamp) return;
        if (pending) dropLate(pending.stamp);
        // 이어 쓰기는 처음 도장을 그대로 둠
        if (type === 'continue' && activeData(message).extra?.[KEY]) return;
        putStamp(message, stamp);
    }

    function onMessageReceived(messageId, type) {
        const message = ctx().chat?.[Number(messageId)];
        if (!message || message.is_user) return;
        if (type === 'command') return onCommandMessage(message);
        if (type === 'first_message' || type === 'extension') return;
        if (type === 'quiet') return onQuietMessage(message);
        onGeneratedMessage(message, type);
    }

    /** /sendas at= 처럼 신호 뒤 채팅을 서버에서 다시 읽으면 메모리에 붙인 도장이 사라져서, 같은 메시지를 찾아 다시 붙임 */
    function reapplyAfterReload() {
        const r = reapply;
        if (!r || Date.now() - r.at > REAPPLY_MS) { reapply = null; return; }
        const message = (ctx().chat || []).find(m => m && !m.is_user && m.send_date === r.send_date && m.mes === r.mes);
        if (!message) return;
        reapply = null;
        if (message.extra?.[KEY]) return;
        putStamp(message, r.stamp);
        if (r.model) restoreModel(message, r.model, r.api);
        saveChatDebounced();
    }

    function onChatChanged() {
        reapplyAfterReload();
        pendingGen = null;
        pendingQuiet = null;
        removed = [];
        remember();
        sweepSoon();
    }

    /**
     * 채팅을 열 때 한 번: 표에서 어느 답도 쓰지 않는 토글 목록을 지움
     * 메시지를 지우는 순간에는 치우지 않는다: /cut 으로 잘라 낸 답이 곧 /sendas 로 다시 들어오면 원래 열쇠를 이어받기 때문.
     * 같은 까닭으로 잘라 낸 답이 아직 짝을 기다리는 동안(removed)에는 건너뜀
     */
    function sweepSoon() {
        clearTimeout(sweepTimer);
        const id = chatId();
        if (!id) return;
        sweepTimer = setTimeout(() => {
            if (chatId() !== id || removed.length) return;
            const meta = ctx().chatMetadata;
            if (!meta?.[TOGGLES_TABLE]) return;
            if (!sweepToggles(meta[TOGGLES_TABLE], ctx().chat, KEY)) return;
            if (!Object.keys(meta[TOGGLES_TABLE]).length) delete meta[TOGGLES_TABLE];
            ctx().saveMetadataDebounced?.();
        }, SWEEP_DELAY_MS);
    }

    // ---------------- 보여 주기 ----------------

    /** 캐릭터 이름을 누르면: 그 답(지금 스와이프)의 정보를 알림으로 (보일 것은 설정에서) */
    function showStamp(messageId) {
        const message = ctx().chat?.[Number(messageId)];
        if (!message || message.is_user) return;
        const data = activeData(message);
        toastStamp(data, message, titleOf(message, messageId, message.swipe_id ?? 0), diffOf(Number(messageId), withToggles(stampOf(data))));
    }

    /** 앞 AI 답과 견준 토글 차이(견줄 수 없으면 null) */
    function diffOf(messageId, stamp) {
        if (!stamp?.toggles) return null;
        return toggleDiff(previousStamp(ctx().chat, messageId, (m) => withToggles(stampOf(activeData(m)))), stamp);
    }

    /** 프리셋 스탬프 패널에 쓸 값: 그 답(지금 스와이프)의 도장, 번역 기록, 앞 답과의 토글 차이. 사람 메시지거나 없는 번호면 null */
    function answerInfo(messageId) {
        const id = Number(messageId);
        const message = ctx().chat?.[id];
        if (!message || message.is_user) return null;
        const data = activeData(message);
        const stamp = withToggles(stampOf(data));
        return { id, title: titleOf(message, id, message.swipe_id ?? 0), data, stamp, translation: translationOf(message), diff: diffOf(id, stamp) };
    }

    /** 알림 제목: 채팅에 없는 답(보관한 답)은 번호가 없어 번호만 뺌 */
    function titleOf(message, messageId, swipe) {
        const swipes = Array.isArray(message.swipes) ? message.swipes.length : 1;
        return `메시지${messageId >= 0 ? ` #${messageId}` : ''}${swipes > 1 ? ` (스와이프 ${swipe + 1})` : ''} 정보`;
    }

    /** 채팅 밖에 둔 답의 한 판: 보이는 판이 아니면 도장 · 번역 기록은 swipe_info 에만 있음 */
    function showSavedStamp(message, swipe) {
        if (!message || message.is_user) return;
        const current = swipe === (message.swipe_id ?? 0);
        const info = Array.isArray(message.swipe_info) ? message.swipe_info[swipe] : null;
        const data = info?.extra ? info : current ? message : (info ?? {});
        const messageId = ctx().chat?.indexOf(message) ?? -1;
        // 토글 목록 표는 채팅마다 따로라, 지금 채팅에 없는 답이면 토글을 찾지 않음(다른 채팅 표의 열쇠일 수 있음)
        toastStamp(data, current ? message : info, titleOf(message, messageId, swipe), null, messageId >= 0);
    }

    /** data = 도장을 읽을 판, source = 번역 기록을 읽을 판, diff = 앞 답과의 토글 차이(채팅 밖 답은 없음), inChat = 지금 채팅의 답인지 */
    function toastStamp(data, source, title, diff = null, inChat = true) {
        const show = settings().show;
        const stamp = inChat ? withToggles(stampOf(data)) : stampOf(data);
        const line = (label, value) => `<b>${escapeHtml(label)}:</b> ${escapeHtml(value)}<br>`;

        const rows = stampRows(stamp, data, show);
        if (show.toggles && Array.isArray(stamp?.toggles)) rows.push(['토글', togglesLine(stamp.toggles, diff)]);
        rows.push(...translationRows(translationOf(source), show));
        let html = rows.map(([label, value]) => line(label, value)).join('');
        const textCompletion = show.templates && rows.some(([label]) => label === '컨텍스트 템플릿');
        if (!html) html = '<small>설정에서 보일 정보를 켜 주세요.</small>';

        toastr.info(html, title, {
            closeButton: true, progressBar: true, positionClass: 'toast-top-center',
            timeOut: textCompletion ? 9000 : 5000, extendedTimeOut: 2000, escapeHtml: false,
        });
    }

    // ---------------- 붙이기 · 떼기 ----------------

    let listeners = [], chatWatch = null, attached = false;
    function onNameClick(e) {
        const name = e.target.closest?.('#chat .mes .name_text');
        if (!name) return;
        const mes = name.closest('.mes');
        if (!mes || mes.getAttribute('is_user') === 'true') return;
        showStamp(mes.getAttribute('mesid'));
    }
    const onSavedStamp = (e) => showSavedStamp(e.detail?.message, e.detail?.swipe);

    /** 신호 듣기 · 이름 누르기를 붙임 */
    function attach() {
        if (attached) return;
        settings();
        const { eventSource, eventTypes } = ctx();
        const listen = (ev, fn) => { eventSource.on(ev, fn); listeners.push([ev, fn]); };
        listen(eventTypes.GENERATION_STARTED, onGenerationStarted);
        listen(eventTypes.MESSAGE_RECEIVED, (id, type) => {
            try { onMessageReceived(id, type); } catch (err) { warn(err); }
            remember();
        });
        listen(eventTypes.MESSAGE_DELETED, onDeleted);
        listen(eventTypes.MESSAGE_SWIPED, onSwiped);
        listen(eventTypes.GENERATION_ENDED, onGenerationDone);
        listen(eventTypes.GENERATION_STOPPED, onGenerationDone);
        listen(eventTypes.MESSAGE_SENT, () => { pendingQuiet = null; });   // 사람이 글을 보내면 QR 흐름은 끝난 것
        listen(eventTypes.CHAT_CHANGED, onChatChanged);
        listen(TRANSLATED_EVENT, (detail) => { try { onTranslated(detail); } catch (err) { warn(err); } });
        for (const ev of [eventTypes.MESSAGE_SENT, eventTypes.MESSAGE_SWIPED, eventTypes.GENERATION_ENDED, eventTypes.USER_MESSAGE_RENDERED, eventTypes.CHARACTER_MESSAGE_RENDERED]) listen(ev, remember);
        remember();
        // 신호 없이 붙는 메시지(다른 확장이 직접 넣은 것)도 사본에 들어가게 — 화면에 메시지가 붙을 때만 (지울 때는 사본을 그대로 둬야 지운 것을 알 수 있음)
        const chatEl = document.getElementById('chat');
        if (chatEl) {
            let queued = false;
            chatWatch = new MutationObserver(records => {
                if (queued || !records.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && n.classList?.contains('mes')))) return;
                queued = true;
                queueMicrotask(() => { queued = false; remember(); });
            });
            chatWatch.observe(chatEl, { childList: true });
        }
        document.addEventListener('click', onNameClick);
        document.addEventListener(SAVED_STAMP_EVENT, onSavedStamp);
        document.body.classList.add(STAMP_ON_CLASS);
        attached = true;
    }

    /** 붙인 것을 전부 떼고 기억해 둔 것을 비움 */
    function detach() {
        if (attached) {
            const { eventSource } = ctx();
            for (const [ev, fn] of listeners) eventSource.removeListener?.(ev, fn);
            document.removeEventListener('click', onNameClick);
            document.removeEventListener(SAVED_STAMP_EVENT, onSavedStamp);
            document.body.classList.remove(STAMP_ON_CLASS);
            chatWatch?.disconnect(); chatWatch = null;
        }
        listeners = []; attached = false;
        clearTimeout(sweepTimer);
        pendingGen = null; pendingQuiet = null; removed = []; snapshot = []; reapply = null;
    }

    return { settings, showStamp, answerInfo, attach, detach };
}
