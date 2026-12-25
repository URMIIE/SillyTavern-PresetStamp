// 프리셋 스탬프에 보일 값 계산(화면 없이 값만): 토글 읽기, 앞 답과 토글 비교, 보일 줄 만들기, 시간과 추론 세기 글.
// 실리태번 모듈을 불러오지 않는다(따로 깔아 쓰는 확장과 같이 쓰려고). 자동 시험: patches/tests/preset-stamp-info.test.mjs

/**
 * 프롬프트 매니저의 지금 순서에서 토글 목록을 만든다: [[identifier, 이름, 1 | 0], …] (프리셋에 놓인 순서)
 * 채팅 기록, 월드인포 같은 자리 표시 칸(marker)은 내용이 아니라 자리라서 뺀다
 * @param {{ identifier: string, enabled: boolean }[]} order
 * @param {(id: string) => ({ name?: string, marker?: boolean } | undefined)} promptOf
 */
export function readToggles(order, promptOf) {
    const list = [];
    for (const entry of Array.isArray(order) ? order : []) {
        const id = entry?.identifier;
        if (!id) continue;
        const prompt = promptOf(id);
        if (!prompt || prompt.marker) continue;
        list.push([String(id), String(prompt.name || id), entry.enabled ? 1 : 0]);
    }
    return list;
}

/** 켜진 토글 수 */
export const onCount = (toggles) => (Array.isArray(toggles) ? toggles.filter(t => t[2]).length : 0);

/** 토글 한 줄 글(알림과 프리셋 스탬프 패널이 같이 씀): '켜짐 24개', 이전 답과 견줬으면 뒤에 '이전 답과 같아요' 나 '이전 답에서 새로 켠 토글 1개, 끈 토글 2개' */
export function togglesLine(toggles, diff) {
    const on = `켜짐 ${onCount(toggles)}개`;
    if (!diff) return on;
    if (!diff.on.length && !diff.off.length) return `${on}, 이전 답과 같아요`;
    const parts = [diff.on.length ? `새로 켠 토글 ${diff.on.length}개` : '', diff.off.length ? `끈 토글 ${diff.off.length}개` : ''].filter(Boolean);
    return `${on}, 이전 답에서 ${parts.join(', ')}`;
}

/** 앞 답과 견주지 못했을 때 창에 붙이는 까닭 */
export const NO_DIFF_NOTE = '이전 답의 토글 기록이 없거나 프리셋이 달라서 견주지 않았어요.';

/** 이름 줄 표시의 값 칸: 바뀐 토글 수(켠 것과 끈 것을 더함) */
export const changedCount = (diff) => (diff ? diff.on.length + diff.off.length : 0);

/** 텍스트 완성 템플릿 값 글: 끈 것(false)은 '꺼짐', 없으면 '' */
export const offText = (v) => (v === false ? '꺼짐' : String(v ?? ''));

/**
 * 앞 답과 견준 토글 차이. 견줄 수 없으면(어느 한쪽 기록이 없거나 프리셋이 다름) null
 * 같은 identifier 를 기준으로: 앞 답에서 꺼져 있었거나 없던 것이 켜졌으면 켬, 켜져 있던 것이 꺼졌거나 지워졌으면 끔
 * removed 는 off 가운데 이번 목록에서 아예 사라진(프리셋에서 지운) 토글 이름
 * @returns {{ on: string[], off: string[], removed: string[], ids: Map<string, 'on' | 'off'> } | null}
 */
export function toggleDiff(prevStamp, stamp) {
    const prev = prevStamp?.toggles, cur = stamp?.toggles;
    if (!Array.isArray(prev) || !Array.isArray(cur)) return null;
    if ((prevStamp.preset ?? null) !== (stamp.preset ?? null)) return null;
    // 같은 목록(채팅 메타데이터 표의 같은 열쇠라 같은 배열)이면 하나씩 견주지 않음: 토글을 안 바꾼 답이 대부분이라 여기서 거의 끝남
    if (prev === cur) return { on: [], off: [], removed: [], ids: new Map() };
    const before = new Map(prev.map(t => [t[0], t]));
    const ids = new Map(), on = [], off = [], removed = [];
    for (const [id, name, enabled] of cur) {
        const was = before.get(id)?.[2] ? 1 : 0;
        if (enabled && !was) { on.push(name); ids.set(id, 'on'); }
        if (!enabled && was) { off.push(name); ids.set(id, 'off'); }
        before.delete(id);
    }
    for (const [id, name, enabled] of before.values()) if (enabled) { off.push(name); removed.push(name); ids.set(id, 'off'); }
    return { on, off, removed, ids };
}

/**
 * 그 답의 토글 가운데 지금 토글과 켜짐이 다른 것: [[identifier, 이름, 그 답 때 값 1 | 0], …] (지금 프리셋에 놓인 순서)
 * 지금 프리셋에 없는 토글(그 뒤에 지운 것)과 그 답에 기록이 없는 토글(그 뒤에 만든 것)은 맞출 값이 없어 뺀다
 * @param {[string, string, 0 | 1][]} stampToggles 그 답의 토글  @param {[string, string, 0 | 1][]} nowToggles 지금 토글
 */
export function togglesToMatch(stampToggles, nowToggles) {
    if (!Array.isArray(stampToggles) || !Array.isArray(nowToggles)) return [];
    const then = new Map(stampToggles.map(t => [t[0], t[2] ? 1 : 0]));
    const list = [];
    for (const [id, name, enabled] of nowToggles) {
        if (!then.has(id)) continue;
        const want = then.get(id);
        if (want !== (enabled ? 1 : 0)) list.push([id, name, want]);
    }
    return list;
}

/**
 * index 번 메시지 바로 앞의 AI 답 하나(사람, 시스템 메시지는 건너뜀)의 도장. 앞 AI 답이 없으면 null
 * @param {object[]} chat @param {number} index @param {(message: object) => object | null} stampOfMessage 그 메시지의 지금 판 도장
 */
export function previousStamp(chat, index, stampOfMessage) {
    for (let i = Math.min(index, chat?.length ?? 0) - 1; i >= 0; i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        return stampOfMessage(m) || null;
    }
    return null;
}

/** 걸린 시간 글: 10초까지는 0.1초 단위, 1분까지는 초, 그 뒤는 분과 초. 못 재면 '' */
export function durationText(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const s = ms / 1000;
    if (s < 9.95) return `${s.toFixed(1)}초`;
    const whole = Math.round(s);
    if (whole < 60) return `${whole}초`;
    const m = Math.floor(whole / 60), rest = whole % 60;
    return rest ? `${m}분 ${rest}초` : `${m}분`;
}

/** 두 시각(Date 글이나 숫자) 사이 ms. 하나라도 못 읽으면 0 */
export function between(start, end) {
    const a = start ? new Date(start).getTime() : NaN, b = end ? new Date(end).getTime() : NaN;
    return Number.isFinite(a) && Number.isFinite(b) && b > a ? b - a : 0;
}

const EFFORT = { auto: '자동', min: '최소', low: '낮음', medium: '보통', high: '높음', max: '최대' };
/** 추론 세기 값(실리태번 reasoning_effort)을 화면 글로. 모르는 값은 그대로 */
export const effortText = (v) => EFFORT[v] || String(v ?? '');

/**
 * 토글 목록을 채팅 정보의 표(table)에 한 번만 두고 열쇠를 돌려준다. 같은 목록이면 같은 열쇠
 * 프리셋 하나에 토글이 수백 개면 답마다 목록을 적을 때 한 판에 20KB 가까이 늘어서, 답에는 열쇠만 적는다
 * 열쇠는 목록 JSON 의 FNV-1a 32비트 값. 다른 목록이 같은 값을 가지면 뒤에 -1, -2 를 붙인다
 */
export function registerToggles(table, list) {
    const text = JSON.stringify(list);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    const base = `t${(h >>> 0).toString(36)}`;
    for (let n = 0; ; n++) {
        const key = n ? `${base}-${n}` : base;
        if (!table[key]) { table[key] = list; return key; }
        if (JSON.stringify(table[key]) === text) return key;
    }
}

/** 채팅의 모든 메시지와 모든 스와이프 도장(extra[stampKey].toggles_key)에서 쓰이는 열쇠 */
export function usedToggleKeys(chat, stampKey) {
    const used = new Set();
    for (const message of Array.isArray(chat) ? chat : []) {
        const swipes = Array.isArray(message?.swipe_info) ? message.swipe_info : [];
        for (const data of [message, ...swipes]) {
            const key = data?.extra?.[stampKey]?.toggles_key;
            if (typeof key === 'string') used.add(key);
        }
    }
    return used;
}

/**
 * 표에서 어느 도장도 쓰지 않는 목록을 지운다(표시 후 정리: 쓰는 열쇠를 다 모은 뒤 나머지를 지움). 지운 수를 돌려준다
 * 답을 지우거나 스와이프를 버려도 표의 목록은 남아서, 이걸 하지 않으면 토글 상태가 바뀔 때마다 표가 끝없이 커진다
 */
export function sweepToggles(table, chat, stampKey) {
    if (!table || typeof table !== 'object') return 0;
    const used = usedToggleKeys(chat, stampKey);
    let removed = 0;
    for (const key of Object.keys(table)) {
        if (used.has(key)) continue;
        delete table[key];
        removed++;
    }
    return removed;
}

/**
 * 생성 칸 줄들 [[이름, 값], …]: 알림과 프리셋 스탬프 패널이 같이 쓴다. flags 는 설정의 켜고 끈 값(알림 것이나 패널 것)
 * 값이 없는 줄은 빼되, 모델과 프리셋은 기록이 없다는 것도 알려 준다
 * '연결 프로필'만 켜고 '모델'은 꺼 둔 채 프로필 없이 받은 답이면 모델을 대신 보인다(무엇으로 만든 답인지는 늘 한 줄 남게)
 */
export function stampRows(stamp, data, flags) {
    const extra = data?.extra || {};
    const rows = [];
    const add = (label, value) => { if (value) rows.push([label, String(value)]); };
    const model = stamp?.model || extra.model || '';
    if (flags.model) add('모델', model || '(알 수 없음)');
    if (flags.api) add('연결', stamp?.api || extra.api);
    if (flags.profile) {
        if (stamp?.profile) add('연결 프로필', stamp.profile);
        else if (!flags.model) add('모델', model);
    }
    if (flags.endpoint) add('엔드포인트', stamp?.endpoint);
    if (flags.preset) add('프리셋', stamp?.preset || '(기록 없음)');
    if (flags.templates && stamp && ('context' in stamp || 'instruct' in stamp || 'sysprompt' in stamp)) {
        const known = (v) => offText(v) || '(알 수 없음)';
        add('컨텍스트 템플릿', known(stamp.context));
        add('지시 템플릿', known(stamp.instruct));
        add('시스템 프롬프트', known(stamp.sysprompt));
    }
    if (flags.time && stamp?.at) add('생성 시작', new Date(stamp.at).toLocaleString('ko-KR'));
    if (flags.duration) add('걸린 시간', durationText(between(data?.gen_started, data?.gen_finished)));
    if (flags.tokens && extra.token_count > 0) add('토큰 수', Number(extra.token_count).toLocaleString('ko-KR'));
    if (flags.reasoning && stamp?.reasoning) add('추론 세기', effortText(stamp.reasoning));
    if (flags.reasoning_time) add('추론 시간', durationText(extra.reasoning_duration));
    return rows;
}

/** 번역 칸 줄들: 번역 모델, (연결 프로필을 켰으면) 번역 연결 프로필, 번역 프롬프트. 기록이 없으면 [] */
export function translationRows(t, flags) {
    if (!t || !flags.translation) return [];
    const rows = [['번역 모델', t.model]];
    if (flags.profile && t.profile) rows.push(['번역 연결 프로필', t.profile]);
    if (t.prompt) rows.push(['번역 프롬프트', t.prompt]);
    return rows.filter(r => r[1]).map(([l, v]) => [l, String(v)]);
}
