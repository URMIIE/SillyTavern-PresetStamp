// 프리셋 스탬프의 �': 답(스�'이프)마다 어떤 모�'� · 프리셋으로 �'들었는�' 그 메시�'에 도장처럼 적어 두고, AI 메시�'의 캐릭터 이름을 누르면 �'림으로 보여 �'.
// 이 �''일�' 따로 깔아 쓰는 확장과 묶�' 안의 기능이 �'자 하나�'�' 같�' 것을 쓴다(한쪽�' 고치면 어긋나�'로 고친 뒤 다른 쪽에 그�''로 복사).
//   그래서 실리태번 모듈을 직접 불러오�' 않는다(폴�'� 깊이�' 달라 경로�' 다르다): 쓰는 쪽이 createPresetStamp 에 넘겨�'다. 설정 칸 · 켜고 끄기는 쓰는 쪽 몫.
// 기록: message.extra.preset_stamp �' swipe_info[n].extra.preset_stamp (실리태번이 스�'이프를 오갈 �' extra 를 같이 옮�')
//   { model, api, preset, profile?, context?, instruct?, sysprompt?, at, via }
//   via: 'gen' 생성 시작 �' · 'cut' /cut → /sendas 로 옮긴 답(원래 도장 이어받�') · 'quiet' /gen → /sendas
// 스�'이프 · 이어 쓰기�' 오류로 끊겨 '''답 받�'''' 신호�' 없을 �'도 생성이 끝난 뒤 �'�', 새 스�'이프는 물려받�' 도장을 �'
// 생성 중에 채�'�을 옮겨 답이 나중에(다른 확장이 �''신 받아) 붙어도, 채�'�마다 기억한 시작 도장을 생성 시각으로 짝�'어 �'�'
// 메시�'를 �'우면 도장도 같이 사라�'고, 분기 채�'�에도 따라감 �'� 따로 정리할 것이 없�'.
// 번역 정보: 번역을 마치면 나는 신호에 번역 모�'�이 실려 있으면 그 �'�에 따로 적어 둠 �'� extra.preset_stamp_translation { model, api?, profile?, prompt?, at }
//   생성 도장과는 다른 칸이라 위의 도장 규칙(이어받기 · 떼기)과 얽히�' 않�'. 번역문(extra.display_text)이 붙어 있는 �'�에서�' 보임
// �'림에 보일 것�' extension_settings.presetStamp.show

/** �'림에 보일 정보의 칸 이름과 화면 �'(설정 칸을 그릴 �' �') */
export const SHOW_ROWS = [['model', '모�'�'], ['api', '연결 종류 (openai · vertexai 등)'], ['profile', '연결 프로필'], ['preset', '프리셋'], ['templates', '�'스트 완성 템�'릿 (컨�'스트 · �'시 · 시스템 프롬프트)'], ['time', '생성 시작 시각'], ['translation', '번역 모�'�']];

/**
 * @param {object} host 실리태번 쪽 도구
 * @param {() => string} host.getGeneratingModel  @param {() => string} host.getGeneratingApi  @param {() => string} host.mainApi �'금 연결 종류(main_api)
 * @param {() => void} host.saveChatDebounced  @param {object} host.extensionSettings  @param {object} host.powerUser
 * @param {(err: unknown) => void} host.warn 오류를 콘솔에 적는 함수
 * @returns {{ settings: () => object, showStamp: (messageId: number | string) => void, attach: () => void, detach: () => void }}
 */
export function createPresetStamp(host) {
    const { getGeneratingModel, getGeneratingApi, mainApi, saveChatDebounced, extensionSettings, powerUser, warn } = host;

    const MODULE = 'presetStamp';
    const KEY = 'preset_stamp';
    const TRANSLATION_KEY = 'preset_stamp_translation';
    const TRANSLATED_EVENT = 'EXTENSION_LLM_TRANSLATE_DONE';   // 번역을 마치면 나는 신호
    // �'림에 보일 것 (설정에서 켜고 끔)
    const SHOW_DEFAULTS = Object.freeze({ model: true, api: false, profile: true, preset: true, templates: true, time: false, translation: true });
    const FALLBACK_DELAY_MS = 1500;        // 생성이 끝난 뒤 '''답 받�'''' 신호�' 없었는�' 확인할 �'�'�'
    const QUIET_TTL_MS = 10 * 60 * 1000;   // /gen 이 오래 걸려도 뒤따르는 /sendas �' 받을 수 있�'
    const REMOVED_TTL_MS = 60 * 1000;      // /cut 바로 뒤 /sendas �' 짝�'�'
    const LATE_TTL_MS = 30 * 60 * 1000;    // 채�'�을 옮긴 뒤 늦�' 붙는 답을 기다리는 시간
    const LATE_MATCH_MS = 5 * 60 * 1000;   // 늦�' 붙�' 답의 생성 시작 시각이 이 도장 시작에서 이�'큼 안이면 같�' 생성
    const REAPPLY_MS = 5000;               // /sendas at= 처럼 신호 뒤 채�'�을 다시 읽으면 그 안에 도장을 다시 붙임
    const SLASH_MODEL = 'slash command';   // 실리태번이 /sendas 메시�'에 적는 모�'� 이름
    const ctx = () => SillyTavern.getContext();

    let pendingGen = null;    // 보통 생성이 시작될 �' �'어 둔 도장 { stamp, type, at, before }
    let pendingQuiet = null;  // quiet 생성(/gen)이 시작될 �' �'어 둔 도장 { stamp, at }
    let snapshot = [];        // 메시�' 목록 사본(참조�') �'� /cut 으로 �'�'진 메시�'를 �'아내려고
    let removed = [];         // 최근 �'�'진 AI 메시�' { msg, at }
    const lateByChat = new Map();   // 채�'� id → 그 채�'�에서 시작한 생성 도장들 [{ stamp, at }] (채�'�을 옮겨도 남�')
    let reapply = null;       // 방금 �'�' /sendas 메시�' { send_date, mes, stamp, at } �'� 채�'�을 다시 읽으면 다시 붙임

    function settings() {
        if (!extensionSettings[MODULE] || typeof extensionSettings[MODULE] !== 'object') extensionSettings[MODULE] = {};
        const s = extensionSettings[MODULE];
        if (!s.show || typeof s.show !== 'object') s.show = {};
        for (const [k, v] of Object.entries(SHOW_DEFAULTS)) if (typeof s.show[k] !== 'boolean') s.show[k] = v;
        return s;
    }

    const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ---------------- 도장 �'들기 ----------------

    function profileName() {
        const cm = extensionSettings.connectionManager;
        const id = cm?.selectedProfile;
        return id ? (cm.profiles?.find(p => p.id === id)?.name || null) : null;
    }

    /** �'금 설정으로 도장 하나 */
    function makeStamp(via) {
        const stamp = { model: '', api: '', preset: null, at: Date.now(), via };
        try { stamp.model = getGeneratingModel() || ''; } catch { /* 연결 전 */ }
        try { stamp.api = getGeneratingApi() || ''; } catch { /* 연결 전 */ }
        try { stamp.preset = ctx().getPresetManager()?.getSelectedPresetName() || null; } catch { /* 프리셋 칸 없�' */ }
        const profile = profileName();
        if (profile) stamp.profile = profile;
        if (mainApi() === 'textgenerationwebui') {
            stamp.context = powerUser.context?.preset || null;
            stamp.instruct = powerUser.instruct?.enabled ? (powerUser.instruct.preset || null) : false;
            stamp.sysprompt = powerUser.sysprompt?.enabled ? (powerUser.sysprompt.name || null) : false;
        }
        return stamp;
    }

    /** �'금 보이는 �'�(스�'이프)의 �'�이터 */
    function activeData(message) {
        const info = Array.isArray(message.swipe_info) ? message.swipe_info[message.swipe_id ?? 0] : null;
        return info?.extra ? info : message;
    }

    /** 생성 시작 시각(ms) �'� 없으면 0 */
    function startedAt(message) {
        const t = message?.gen_started ? new Date(message.gen_started).getTime() : 0;
        return Number.isFinite(t) ? t : 0;
    }

    /** 메시�'�' �'금 스�'이프 둘 다에 도장 */
    function putStamp(message, stamp) {
        message.extra = message.extra || {};
        message.extra[KEY] = stamp;
        const info = Array.isArray(message.swipe_info) ? message.swipe_info[message.swipe_id ?? 0] : null;
        if (info) {
            info.extra = info.extra || {};
            info.extra[KEY] = structuredClone(stamp);
        }
    }

    /** 예전 프리셋 기록 확장이 남긴 chat_metadata.presetsBySwipeKey 를 읽기�' 함 */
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

    /** 그 �'�의 도장: 우리 도장 → 예전 기록 → 없�' */
    function stampOf(data) {
        return data?.extra?.[KEY] || legacyStamp(data) || null;
    }

    // ---------------- 번역 정보 ----------------

    /** '''번역 끝''' 신호에 번역 모�'�이 실려 있으면 그 답(�'금 스�'이프)에 적�'. 실려 있�' 않으면(�'장해 둔 번역을 다시 붙인 경우 등) 아무것도 안 함 */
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

    /** 그 답의 번역 정보 �'� 번역문이 붙어 있을 �'�'(번역을 �'웠거나 새로 �'든 스�'이프에 딸려 온 옛 기록�' 보이�' 않�') */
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

    /** 새 �' 안에 방금 �'운 메시�' �'이 그�''로 들어 있으면 그 메시�' ('''디�'일''' 같�' QR) */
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

    // ---------------- 채�'�을 옮긴 뒤 늦�' 붙는 답 ----------------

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

    /** 이 메시�'(�'금 �'�)의 생성 시작 시각과 맞는 이 채�'�의 시작 도장을 꺼냄 */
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
            pendingQuiet = null;   // 보통 생성이 시작되면 앞선 /gen 흐름�' 끝난 것
        }
    }

    /** 새 스�'이프를 �'들기 시작할 �': 실리태번이 새 스�'이프에 앞 스�'이프의 extra 를 물려주�'로 그 도장을 �' */
    function onSwiped(messageId) {
        const message = ctx().chat?.[Number(messageId)];
        if (!message?.extra?.[KEY] || message.is_user) return;
        const id = message.swipe_id ?? 0;
        if (Array.isArray(message.swipe_info) && !message.swipe_info[id]) delete message.extra[KEY];
    }

    /**
     * 생성이 끝났는�'� '''답 받�'''' 신호�' 없었으면(스�'이프 · 이어 쓰기�' 도중에 오류로 끊긴 경우 실리태번이 안 보냄)
     * 이번 생성으로 �'이 생긴 마�'막 답에 도장을 �'�'
     */
    function onGenerationDone() {
        const pending = pendingGen;
        if (!pending) return;
        setTimeout(() => {
            if (pendingGen !== pending) return; // 그새 '''답 받�''''에서 �'었거나 새 생성이 시작됨
            pendingGen = null;
            const message = ctx().chat?.at(-1);
            if (!message || message.is_user || message.is_system) return;
            if (activeData(message).extra?.[KEY] && pending.type === 'continue') return;
            const t = startedAt(message);
            // 이번 생성으로 바�'� 답�' (앞 답보다 늦�', 이번 생성 시작 즈�'에 시작한 것)
            if (!t || t <= pending.before || t < pending.at - 60 * 1000) return;
            putStamp(message, pending.stamp);
            dropLate(pending.stamp);
            saveChatDebounced();
        }, FALLBACK_DELAY_MS);
    }

    /** 실리태번 자체 기록(시간 �'자에 마우스를 올리면 보이는 모�'�)을 그 답과 �'금 스�'이프 둘 다에서 원래 모�'�로 */
    function restoreModel(message, model, api) {
        for (const target of new Set([message, activeData(message)])) {
            target.extra = target.extra || {};
            target.extra.model = model;
            if (api) target.extra.api = api;
        }
    }

    /** /sendas 등으로 들어온 답: 방금 잘라 낸 답을 다시 넣�' 것이면 그 도장을 이어받고, /gen 뒤에 온 것이면 그�' �'어 둔 도장을 �' */
    function onCommandMessage(message) {
        // 잘라 낸 답의 짝�'터 찾�'(다른 확장이 먼�' 모�'�을 고쳐 놓았을 수도 있어서). 짝이 없으면 실리태번이 모�'�을 'slash command' 로 적�' 메시�'�'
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
        // 잘라 다시 넣�' 답이면 실리태번 자체 기록도 원래 모�'�로. /gen 짝�' 시간으로�' 맞춘 것이라 건드리�' 않�'
        if (source && stamp.model && stamp.model !== SLASH_MODEL) restoreModel(message, stamp.model, stamp.api);
        saveChatDebounced();
    }

    /** quiet 생성이 채�'�에 답으로 들어온 경우(quietToLoud) */
    function onQuietMessage(message) {
        if (!pendingQuiet) return;
        const stamp = { ...pendingQuiet.stamp, via: 'gen' };
        pendingQuiet = null;
        putStamp(message, stamp);
    }

    /** 보통 생성 · 스�'이프 · 이어 쓰기로 온 답 */
    function onGeneratedMessage(message, type) {
        pendingQuiet = null;   // 생성한 답이 왔으면 앞선 /gen 흐름�' 끝난 것
        const pending = pendingGen;
        pendingGen = null;
        // 생성 중에 채�'�을 옮겨 �''기 도장이 없으면: 이 채�'�에서 시작한 생성 중 시각이 맞는 것
        const stamp = pending ? pending.stamp : takeLate(message);
        if (!stamp) return;
        if (pending) dropLate(pending.stamp);
        // 이어 쓰기는 처�' 도장을 그�''로 둠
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

    /** /sendas at= 처럼 신호 뒤 채�'�을 서버에서 다시 읽으면 메모리에 붙인 도장이 사라져서, 같�' 메시�'를 찾아 다시 붙임 */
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
    }

    // ---------------- 보여 주기 ----------------

    function offText(v) {
        return v === false ? '꺼짐' : (v || '(�' 수 없�')');
    }

    /** 캐릭터 이름을 누르면: 그 답(�'금 스�'이프)의 정보를 �'림으로 (보일 것�' 설정에서) */
    function showStamp(messageId) {
        const message = ctx().chat?.[Number(messageId)];
        if (!message || message.is_user) return;
        const show = settings().show;
        const data = activeData(message);
        const stamp = stampOf(data);
        const swipes = Array.isArray(message.swipes) ? message.swipes.length : 1;
        const title = `메시�' #${messageId}${swipes > 1 ? ` (스�'이프 ${(message.swipe_id ?? 0) + 1})` : ''} 정보`;
        const line = (label, value) => `<b>${escapeHtml(label)}:</b> ${escapeHtml(value)}<br>`;

        let html = '';
        if (show.model) html += line('모�'�', stamp?.model || data.extra?.model || '(�' 수 없�')');
        if (show.api && (stamp?.api || data.extra?.api)) html += line('연결', stamp?.api || data.extra.api);
        if (show.profile && stamp?.profile) html += line('연결 프로필', stamp.profile);
        if (show.preset) html += line('프리셋', stamp?.preset || '(기록 없�')');
        const textCompletion = show.templates && stamp && ('context' in stamp || 'instruct' in stamp || 'sysprompt' in stamp);
        if (textCompletion) {
            html += line('컨�'스트 템�'릿', offText(stamp.context));
            html += line('�'시 템�'릿', offText(stamp.instruct));
            html += line('시스템 프롬프트', offText(stamp.sysprompt));
        }
        if (show.time && stamp?.at) html += line('생성 시작', new Date(stamp.at).toLocaleString('ko-KR'));
        const translation = show.translation ? translationOf(message) : null;
        if (translation) {
            html += line('번역 모�'�', translation.model);
            if (show.profile && translation.profile) html += line('번역 연결 프로필', translation.profile);
            if (translation.prompt) html += line('번역 프롬프트', translation.prompt);
        }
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
        listen(eventTypes.MESSAGE_SENT, () => { pendingQuiet = null; });   // 사�'이 �'을 보내면 QR 흐름�' 끝난 것
        listen(eventTypes.CHAT_CHANGED, onChatChanged);
        listen(TRANSLATED_EVENT, (detail) => { try { onTranslated(detail); } catch (err) { warn(err); } });
        for (const ev of [eventTypes.MESSAGE_SENT, eventTypes.MESSAGE_SWIPED, eventTypes.GENERATION_ENDED, eventTypes.USER_MESSAGE_RENDERED, eventTypes.CHARACTER_MESSAGE_RENDERED]) listen(ev, remember);
        remember();
        // 신호 없이 붙는 메시�'(다른 확장이 직접 넣�' 것)도 사본에 들어�'�' �'� 화면에 메시�'�' 붙을 �'�' (�'울 �'는 사본을 그�''로 둬야 �'운 것을 �' 수 있�')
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
        attached = true;
    }

    /** 붙인 것을 전�' 떼고 기억해 둔 것을 비�' */
    function detach() {
        if (attached) {
            const { eventSource } = ctx();
            for (const [ev, fn] of listeners) eventSource.removeListener?.(ev, fn);
            document.removeEventListener('click', onNameClick);
            chatWatch?.disconnect(); chatWatch = null;
        }
        listeners = []; attached = false;
        pendingGen = null; pendingQuiet = null; removed = []; snapshot = []; reapply = null;
    }

    return { settings, showStamp, attach, detach };
}
