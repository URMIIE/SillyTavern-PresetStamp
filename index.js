// Preset Stamp — 답(스와이프)마다 어떤 모델 · 프리셋으로 만들었는지 그 메시지에 도장처럼 적어 두고, AI 메시지의 캐릭터 이름을 누르면 알림으로 보여 줌.
// 하는 일은 core.js 에 있고, 여기는 설정 칸과 시작만 맡는다.
// 채팅 표시(이름 줄의 '토글 1개 바뀜', 메시지 버튼의 도장 아이콘, 프리셋 스탬프 패널)는 marks.js 와 view.js 에.

import { getGeneratingModel, getGeneratingApi, main_api, saveChatDebounced, is_send_press } from '../../../../script.js';
import { promptManager } from '../../../openai.js';
import { extension_settings } from '../../../extensions.js';
import { power_user } from '../../../power-user.js';
import { createPresetStamp, SHOW_ROWS } from './core.js';
import { readToggles } from './preset-stamp-info.js';
import * as marks from './marks.js';

const ctx = () => SillyTavern.getContext();

const core = createPresetStamp({
    getGeneratingModel, getGeneratingApi, mainApi: () => main_api, saveChatDebounced,
    extensionSettings: extension_settings, powerUser: power_user, getPromptManager: () => promptManager,
    warn: (err) => console.warn('[Preset Stamp]', err),
});

// ---------------- 패널의 맞추기 버튼: 지금 토글, 연결 프로필, 프리셋을 읽고 그 답 때 값으로 바꾸기 ----------------
// 채팅 완성일 때만. 실리태번이 켜고 끌 수 없게 둔 프롬프트는 읽을 때부터 빼서 맞출 목록에 들지 않음
function togglesNow() {
    const pm = promptManager;
    if (main_api !== 'openai' || !pm?.activeCharacter) return null;
    const allowed = (id) => { const prompt = pm.getPromptById(id); return prompt && pm.isPromptToggleAllowed(prompt) ? prompt : undefined; };
    return readToggles(pm.getPromptOrderForCharacter(pm.activeCharacter), allowed);
}
function presetNow() {
    try { return ctx().getPresetManager()?.getSelectedPresetName() || null; } catch { return null; }
}
/** list = [[identifier, 이름, 1 | 0], …] 대로 켜고 끔 → 바꾼 수. 프롬프트 목록을 다시 그리고 프리셋 설정에 저장 */
function applyToggles(list) {
    const pm = promptManager;
    if (!pm?.activeCharacter) return 0;
    const want = new Map(list.map(([id, , enabled]) => [id, !!enabled]));
    let changed = 0;
    for (const entry of pm.getPromptOrderForCharacter(pm.activeCharacter) || []) {
        if (!want.has(entry.identifier) || !!entry.enabled === want.get(entry.identifier)) continue;
        entry.enabled = want.get(entry.identifier);
        changed++;
    }
    if (!changed) return 0;
    if (typeof pm.renderDebounced === 'function') pm.renderDebounced();
    else pm.render();
    Promise.resolve(pm.saveServiceSettings()).catch(err => console.warn('[Preset Stamp]', err));
    return changed;
}
// 패널의 '같은 설정으로': 연결 프로필과 프리셋을 읽고 바꾸기. 이름으로 찾고, 목록에 없는 이름이면 바꾸지 않음
const profiles = () => ctx().extensionSettings?.connectionManager || {};
const profileNow = () => { const cm = profiles(); return cm.profiles?.find(p => p.id === cm.selectedProfile)?.name || null; };
const hasProfile = (name) => !!name && !!profiles().profiles?.some(p => p.name === name);
async function useProfile(name) {
    if (!hasProfile(name)) return false;
    await ctx().executeSlashCommandsWithOptions(`/profile await=true ${JSON.stringify(name)}`);
    return profileNow() === name;
}
const presetValue = (name) => { try { return ctx().getPresetManager()?.findPreset(name); } catch { return undefined; } };
const hasPreset = (name) => !!name && presetValue(name) !== undefined;
async function usePreset(name) {
    const value = presetValue(name);
    if (value === undefined) return false;
    await ctx().getPresetManager().selectPreset(value);
    return presetNow() === name;
}
const toggleHost = { now: togglesNow, preset: presetNow, apply: applyToggles, profile: profileNow, hasProfile, useProfile, hasPreset, usePreset, busy: () => is_send_press };

// 줄마다 알림(이름을 누르면 뜨는 것)과 패널(도장 아이콘으로 여는 것)을 따로 켬. 값은 settings().show 와 .panel
const PARTS = [['show', '알림'], ['panel', '패널']];

/** 확장 칸에 설정 줄을 넣음: 이름 줄 표시 켜고 끄기, 알림과 패널에 보일 정보 */
async function addSettings() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', await (await fetch(new URL('settings.html', import.meta.url))).text());
    const box = document.querySelector('#ps_settings .inline-drawer-content');
    const cells = (k, t) => PARTS.map(([part, name]) => `<input type="checkbox" data-part="${part}" data-k="${k}" aria-label="${t}, ${name}">`).join('');
    box.insertAdjacentHTML('beforeend', `<div class="ps-grid"><span></span>${PARTS.map(([, name]) => `<span class="ps-col">${name}</span>`).join('')}
${SHOW_ROWS.map(([k, t]) => `<span class="ps-name">${t}</span>${cells(k, t)}`).join('')}</div>`);
    const s = core.settings();
    const chip = box.querySelector('[data-k="chip"]');
    chip.checked = s.chip !== false;
    chip.addEventListener('change', () => {
        core.settings().chip = chip.checked;
        SillyTavern.getContext().saveSettingsDebounced();
        marks.repaint();
    });
    for (const input of box.querySelectorAll('input[data-part]')) {
        const { part, k } = input.dataset;
        input.checked = !!s[part][k];
        input.addEventListener('change', () => {
            core.settings()[part][k] = input.checked;
            SillyTavern.getContext().saveSettingsDebounced();
            if (part === 'panel') marks.repaint();
        });
    }
}

jQuery(async () => {
    core.attach();
    marks.start(core, toggleHost);
    try { await addSettings(); } catch (err) { console.warn('[Preset Stamp] settings', err); }
});
