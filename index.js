// Preset Stamp — 답(스와이프)마다 어떤 모델 · 프리셋으로 만들었는지 그 메시지에 도장처럼 적어 두고, AI 메시지의 캐릭터 이름을 누르면 알림으로 보여 줌.
// 하는 일은 core.js 에 있고, 여기는 설정 칸과 시작만 맡는다.

import { getGeneratingModel, getGeneratingApi, main_api, saveChatDebounced } from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { power_user } from '../../../power-user.js';
import { createPresetStamp, SHOW_ROWS } from './core.js';

const core = createPresetStamp({
    getGeneratingModel, getGeneratingApi, mainApi: () => main_api, saveChatDebounced,
    extensionSettings: extension_settings, powerUser: power_user,
    warn: (err) => console.warn('[Preset Stamp]', err),
});

/** 확장 칸에 설정 줄을 넣음: 알림에 보일 정보를 켜고 끔 */
async function addSettings() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', await (await fetch(new URL('settings.html', import.meta.url))).text());
    const box = document.querySelector('#ps_settings .inline-drawer-content');
    box.insertAdjacentHTML('beforeend', SHOW_ROWS.map(([key, text]) => `<label class="checkbox_label"><input type="checkbox" data-show="${key}"><span>${text}</span></label>`).join(''));
    const show = core.settings().show;
    for (const input of box.querySelectorAll('input[data-show]')) {
        input.checked = !!show[input.dataset.show];
        input.addEventListener('change', () => {
            core.settings().show[input.dataset.show] = input.checked;
            SillyTavern.getContext().saveSettingsDebounced();
        });
    }
}

jQuery(async () => {
    core.attach();
    try { await addSettings(); } catch (err) { console.warn('[Preset Stamp] settings', err); }
});
