// Preset Stamp — 답(스와이프)마다 어떤 모델 · 프리셋으로 만들었는지 그 메시지에 도장처럼 적어 두고, AI 메시지의 캐릭터 이름을 누르면 알림으로 보여 줌.
// 하는 일은 core.js 에 있고, 여기는 설정 칸과 시작만 맡는다.
// 채팅 표시(이름 줄의 '토글 1개 바뀜', 메시지 버튼의 도장 아이콘, 프리셋 스탬프 패널)는 marks.js 와 view.js 에.

import { getGeneratingModel, getGeneratingApi, main_api, saveChatDebounced } from '../../../../script.js';
import { promptManager } from '../../../openai.js';
import { extension_settings } from '../../../extensions.js';
import { power_user } from '../../../power-user.js';
import { createPresetStamp, SHOW_ROWS } from './core.js';
import * as marks from './marks.js';

const core = createPresetStamp({
    getGeneratingModel, getGeneratingApi, mainApi: () => main_api, saveChatDebounced,
    extensionSettings: extension_settings, powerUser: power_user, getPromptManager: () => promptManager,
    warn: (err) => console.warn('[Preset Stamp]', err),
});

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
    marks.start(core);
    try { await addSettings(); } catch (err) { console.warn('[Preset Stamp] settings', err); }
});
