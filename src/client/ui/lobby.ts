/**
 * ロビー画面の描画(接続・ルーム作成/参加/退出)。Phase 1の範囲。
 */

import { CLASSIC_RULES, type PublicRoomState, type RuleOptions } from '../../shared/types.js';

/** ホストが待合室で選んでいるルール。room:stateのたびに画面が作り直されても選択を保つため、モジュールに置く。 */
let selectedRules: RuleOptions = CLASSIC_RULES;

function buildRuleSelector(): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'panel rule-selector';

  const heading = document.createElement('div');
  heading.className = 'rule-selector-heading';
  heading.textContent = 'ルールを選ぶ';
  panel.appendChild(heading);

  // ルールセットを切り替えたらオプション欄の有無が変わるので、パネルごと作り直す。
  const rerender = (): void => {
    panel.replaceWith(buildRuleSelector());
  };

  const addRadio = (label: string, description: string, ruleset: RuleOptions['ruleset']): void => {
    const row = document.createElement('label');
    row.className = 'rule-option';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'ruleset';
    input.checked = selectedRules.ruleset === ruleset;
    input.addEventListener('change', () => {
      selectedRules = ruleset === 'classic' ? CLASSIC_RULES : { ruleset: 'cuffs', chanceCards: false, fiveCuffs: false };
      rerender();
    });
    row.appendChild(input);
    const text = document.createElement('span');
    text.innerHTML = `<b>${label}</b><br><small>${description}</small>`;
    row.appendChild(text);
    panel.appendChild(row);
  };

  addRadio('刑期トークン(従来ルール)', '刑期①を先に0にした人の勝ち。最大4ラウンド。', 'classic');
  addRadio('手錠ルール(ver5試作)', '囚人カードの手錠を先に全部外した人の勝ち。ラウンド数の上限なし。', 'cuffs');

  if (selectedRules.ruleset === 'cuffs') {
    const addCheckbox = (label: string, key: 'chanceCards' | 'fiveCuffs'): void => {
      const row = document.createElement('label');
      row.className = 'rule-option rule-option--sub';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = selectedRules[key];
      input.addEventListener('change', () => {
        selectedRules = { ...selectedRules, [key]: input.checked };
      });
      row.appendChild(input);
      const text = document.createElement('span');
      text.textContent = label;
      row.appendChild(text);
      panel.appendChild(row);
    };
    addCheckbox('オプションA: チャンスカードを入れる', 'chanceCards');
    addCheckbox('オプションB: 手錠を5つにする(首を追加・長め)', 'fiveCuffs');
  }

  return panel;
}

export interface LobbyFormCallbacks {
  readonly onCreate: (name: string) => void;
  readonly onJoin: (code: string, name: string) => void;
}

export function renderLobbyForm(container: HTMLElement, callbacks: LobbyFormCallbacks, errorMessage: string | null): void {
  container.innerHTML = '';

  const title = document.createElement('h1');
  title.textContent = '🔒 GOTOJAIL!(刑務所に行け!)';
  container.appendChild(title);

  if (errorMessage !== null) {
    const error = document.createElement('div');
    error.className = 'error';
    error.textContent = errorMessage;
    container.appendChild(error);
  }

  const panel = document.createElement('div');
  panel.className = 'panel';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = '表示名(例: うさぎA)';
  nameInput.maxLength = 20;
  panel.appendChild(nameInput);

  const createButton = document.createElement('button');
  createButton.textContent = '新しいルームを作る';
  createButton.addEventListener('click', () => {
    callbacks.onCreate(nameInput.value);
  });
  panel.appendChild(createButton);

  container.appendChild(panel);

  const joinPanel = document.createElement('div');
  joinPanel.className = 'panel';

  const codeInput = document.createElement('input');
  codeInput.type = 'text';
  codeInput.placeholder = 'ルームコード(4文字)';
  codeInput.maxLength = 4;
  codeInput.style.textTransform = 'uppercase';
  joinPanel.appendChild(codeInput);

  const joinNameInput = document.createElement('input');
  joinNameInput.type = 'text';
  joinNameInput.placeholder = '表示名(例: うさぎB)';
  joinNameInput.maxLength = 20;
  joinPanel.appendChild(joinNameInput);

  const joinButton = document.createElement('button');
  joinButton.className = 'secondary';
  joinButton.textContent = 'ルームに参加する';
  joinButton.addEventListener('click', () => {
    callbacks.onJoin(codeInput.value, joinNameInput.value);
  });
  joinPanel.appendChild(joinButton);

  container.appendChild(joinPanel);
}

export function renderReconnecting(container: HTMLElement): void {
  container.innerHTML = '';
  const title = document.createElement('h1');
  title.textContent = '🔒 GOTOJAIL!(刑務所に行け!)';
  container.appendChild(title);

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.textContent = '再接続中…';
  container.appendChild(panel);
}

export interface WaitingRoomCallbacks {
  readonly onLeave: () => void;
  readonly onStart: (options: RuleOptions) => void;
}

export function renderWaitingRoom(
  container: HTMLElement,
  room: PublicRoomState,
  selfPlayerId: string,
  callbacks: WaitingRoomCallbacks,
): void {
  container.innerHTML = '';

  const title = document.createElement('h1');
  title.textContent = '🔒 GOTOJAIL!(刑務所に行け!)';
  container.appendChild(title);

  const panel = document.createElement('div');
  panel.className = 'panel';

  const codeLabel = document.createElement('div');
  codeLabel.textContent = 'このコードを他のプレイヤーに共有してください';
  panel.appendChild(codeLabel);

  const code = document.createElement('div');
  code.className = 'room-code';
  code.textContent = room.code;
  panel.appendChild(code);

  const list = document.createElement('ul');
  list.className = 'player-list';
  for (const player of room.players) {
    const li = document.createElement('li');
    const isSelf = player.id === selfPlayerId;

    const nameSpan = document.createElement('span');
    nameSpan.className = isSelf ? 'you' : player.connected ? '' : 'disconnected';
    nameSpan.textContent = `${player.name}${isSelf ? '(あなた)' : ''}${player.connected ? '' : '(切断中)'}`;
    li.appendChild(nameSpan);

    if (player.isHost) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'ホスト';
      li.appendChild(badge);
    }

    list.appendChild(li);
  }
  panel.appendChild(list);

  const countLabel = document.createElement('div');
  countLabel.textContent = `${room.players.length} / ${room.maxPlayers}人 (最低${room.minPlayers}人)`;
  panel.appendChild(countLabel);

  container.appendChild(panel);

  const self = room.players.find((p) => p.id === selfPlayerId);
  if (self?.isHost === true) {
    container.appendChild(buildRuleSelector());

    const startButton = document.createElement('button');
    startButton.textContent = 'ゲームを開始する';
    startButton.disabled = room.players.length < room.minPlayers;
    startButton.addEventListener('click', () => {
      callbacks.onStart(selectedRules);
    });
    container.appendChild(startButton);
  }

  const leaveButton = document.createElement('button');
  leaveButton.className = 'secondary';
  leaveButton.textContent = 'ルームを退出する';
  leaveButton.addEventListener('click', () => {
    callbacks.onLeave();
  });
  container.appendChild(leaveButton);
}
