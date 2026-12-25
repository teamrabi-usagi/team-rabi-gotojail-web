/**
 * ロビー画面の描画(接続・ルーム作成/参加/退出)。Phase 1の範囲。
 */

import { OFFICIAL_MIN_PLAYERS, RULES_VERSIONS, type PublicRoomState, type RulesVersion } from '../../shared/types.js';
import type { V7PlayMode } from '../../shared/v7/engine.js';
import { CPU_LEVELS, CPU_LEVEL_LABELS, type CpuLevel } from '../../shared/cpu/cpuPlayer.js';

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

const V9_NOTE =
  '3〜6人。毎手番、全員が手札2枚から1枚を「表」か「罠(裏)」で同時に出す。まだ出ていない数字を表で出せば★年の減刑、出ていた数字や同じ手番のかぶりは0年。他人の罠と同じ数字を表で出すと、罠の持ち主が★×2年(罠は1回戦に2枚まで、6人は1枚)。3回戦の合計減刑が一番多い人の勝ち。';

const V10_NOTE =
  '2〜6人。手札3枚は自分だけ見えない(他の人には見える。いつも昇順)。手番に「止める」か、残っている誰かの手札から1枚「抜く」。自分の手札か手元と同じ数字ならアウト(手元を全部失う)、セーフなら手元に置いて★が点。抜いた人が山札から補充する。アウトした時に手札3枚の数字を言い、2つ以上合えば手錠が外れて★合計2倍。3回戦の合計で勝負。';

const V11_NOTE =
  '2〜6人。手札3枚は自分だけ見えない(他の人には見える。回戦のあいだ固定)。手番に「止める」か「山札から1枚引く」。引いた札は、自分の手元に置く(★がまるごと点。自分の手札か手元と同じ数字ならアウトで、その回の★を全部失う)か、まだ残っている人に渡して山分け(相手と自分が山分けの★をもらう。相手の手札・手元と同じ数字は渡せない。いつでも捨ててもよい(★なし))。アウトした時に手札3枚の数字を言い、2つ以上合えば手錠が外れてゲーム終了時に★合計+★5。3回戦の合計で勝負(3回戦だけ★×2。手錠の+★5は倍にしない)。';

const V12_NOTE =
  '2〜6人。みのがし札(1人1枚、囚人番号入り)はゲーム中1回だけ自分のアウトを無かったことにできる(札は捨て、その山はその回戦もう引けない)。使わなければ終了時+★5(倍にしない)。山札は3つ(軽い山1〜6各3枚★2・ふつうの山7〜11各4枚★3・重い山12〜15各6枚★4)。各山から1枚ずつの手札3枚は自分だけ見えない。手番に「止める」か「好きな山から1枚引く」。引いた札は、自分の場に置く(山の★。自分の手札か場と同じ数字ならアウト)・まだ続けている他の人の場に山分け(お互い★1。相手の手札か場と同じ数字は渡せない。自分の手札か自分の場(横向きに渡された札も)と同じ数字を置いたらアウト。渡された枚数の差は1枚まで)のどちらか(捨てることはできない。渡せる相手がいなければ自分の場に置くしかない)。各山に看守札が1枚ずつ(引いても手番は終わらず、イベントのあと引いた人が続ける)。めくると看守イベント山(①罪の上乗せ②罪の交換③罪の取引)から1枚引いてそのイベントが起きる(①は場の札を捨てずに誰でも参加できる。アウトした人も)。アウトしたら手札の数字を2つ当てれば手錠が外れる(ゲーム終了時★7、倍にしない)。3回戦、3回戦だけ★×2(4〜6人のとき。2〜3人は×2なし)。同点は手錠が外れている人の勝ち。最初にアウトした人が次の回戦のスタート。看守イベント②③は、参加したい人が場の札を1枚(本人が選んで)捨てて参加する(①は捨てずに誰でも参加)。仮決め: 看守のイベント中に出た看守札は捨てて引き直し。';

const RULES_LABELS: Readonly<Record<RulesVersion, string>> = {
  6: 'ver6(ボムとチャンス)',
  7: 'ver7(インカの黄金風)',
  9: 'ver9(数字かぶりと罠)',
  10: 'ver10(公開ババ抜き)',
  11: 'ver11(置くか渡して山分け)',
  12: 'ver12(3つの山札)',
};

const RULES_NOTES: Readonly<Record<RulesVersion, string>> = {
  6: '刑期トークンを受け取らないように、ボムを避けてセーフをめくる。4ラウンドで刑期が一番少ない人の勝ち。',
  9: V9_NOTE,
  10: V10_NOTE,
  11: V11_NOTE,
  12: V12_NOTE,
  7: '刑期40年から。手札のどこからでもめくって減刑を積み、アウトを合計3つめくったら0(2アウトは1枚で2つ)。看守をめくると看守イベント(見回り・差し入れ・抜き打ち検査・居眠り・厳戒態勢・恩赦のうわさ)が起きる。ラウンドの後は出目カード(OKの目)を手番順に山札から引いて(1枚刑期1年、ゲーム終了時に払う)、12面ダイスで手錠外し。手錠を外して刑期が一番少ない人の勝ち。',
};

const V7_MODE_LABELS: Readonly<Record<V7PlayMode, string>> = {
  turn: '手番順(1人1枚ずつ)',
  simultaneous: '同時(砂時計あり)',
};

export interface WaitingRoomCallbacks {
  readonly onLeave: () => void;
  readonly onStart: () => void;
  readonly onAddCpu: (level: CpuLevel) => void;
  readonly onRemoveCpu: (playerId: string) => void;
  readonly onSetRules: (version: RulesVersion) => void;
  readonly onSetV7Mode: (mode: V7PlayMode) => void;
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

  const isHostSelf = room.players.find((p) => p.id === selfPlayerId)?.isHost === true;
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

    if (player.cpuLevel !== null) {
      const badge = document.createElement('span');
      badge.className = 'badge cpu-badge';
      badge.textContent = 'CPU';
      li.appendChild(badge);
      if (isHostSelf) {
        const remove = document.createElement('button');
        remove.className = 'secondary cpu-remove';
        remove.textContent = '外す';
        remove.addEventListener('click', () => callbacks.onRemoveCpu(player.id));
        li.appendChild(remove);
      }
    }

    list.appendChild(li);
  }
  panel.appendChild(list);

  const countLabel = document.createElement('div');
  countLabel.textContent = `${room.players.length} / ${room.maxPlayers}人 (最低${room.minPlayers}人)`;
  panel.appendChild(countLabel);

  if (room.players.length > 0 && room.players.length < OFFICIAL_MIN_PLAYERS && room.rulesVersion !== 10 && room.rulesVersion !== 11 && room.rulesVersion !== 12) {
    const note = document.createElement('div');
    note.className = 'lobby-note';
    note.textContent =
      room.rulesVersion === 9
        ? `ver${room.rulesVersion}は${OFFICIAL_MIN_PLAYERS}〜${room.maxPlayers}人で遊びます。CPUを足すか、他の人を待ってください。`
        : room.rulesVersion === 7
        ? `正式な人数は${OFFICIAL_MIN_PLAYERS}〜${room.maxPlayers}人です。2人でも遊べます(おまけ)。`
        : `正式な人数は${OFFICIAL_MIN_PLAYERS}〜${room.maxPlayers}人です。2人で始めると「おまけルール」(看守イベントなし)になります。`;
    panel.appendChild(note);
  }

  container.appendChild(panel);

  const self = room.players.find((p) => p.id === selfPlayerId);

  const rulesPanel = document.createElement('div');
  rulesPanel.className = 'panel rules-select';
  const rulesLabel = document.createElement('div');
  rulesLabel.textContent = self?.isHost === true ? 'ルールを選ぶ:' : `ルール: ${RULES_LABELS[room.rulesVersion]}(ホストが選びます)`;
  rulesPanel.appendChild(rulesLabel);
  if (self?.isHost === true) {
    const row = document.createElement('div');
    row.className = 'chat-count-row';
    // 新しい版から並べる(既定は一番新しい版)。
    for (const version of [...RULES_VERSIONS].sort((a, b) => b - a)) {
      const btn = document.createElement('button');
      btn.className = `chat-chip${room.rulesVersion === version ? ' chat-chip--active' : ''}`;
      btn.textContent = RULES_LABELS[version];
      btn.addEventListener('click', () => callbacks.onSetRules(version));
      row.appendChild(btn);
    }
    rulesPanel.appendChild(row);
  }
  const rulesNote = document.createElement('div');
  rulesNote.className = 'lobby-note';
  rulesNote.textContent = RULES_NOTES[room.rulesVersion];
  rulesPanel.appendChild(rulesNote);
  if (room.rulesVersion === 7) {
    const modeLabel = document.createElement('div');
    modeLabel.textContent = self?.isHost === true ? '進め方を選ぶ:' : `進め方: ${V7_MODE_LABELS[room.v7Mode]}(ホストが選びます)`;
    rulesPanel.appendChild(modeLabel);
    if (self?.isHost === true) {
      const row = document.createElement('div');
      row.className = 'chat-count-row';
      for (const mode of ['turn', 'simultaneous'] as const) {
        const btn = document.createElement('button');
        btn.className = `chat-chip${room.v7Mode === mode ? ' chat-chip--active' : ''}`;
        btn.textContent = V7_MODE_LABELS[mode];
        btn.addEventListener('click', () => callbacks.onSetV7Mode(mode));
        row.appendChild(btn);
      }
      rulesPanel.appendChild(row);
    }
  }
  container.appendChild(rulesPanel);
  if (self?.isHost === true) {
    if (room.players.length < room.maxPlayers) {
      const cpuRow = document.createElement('div');
      cpuRow.className = 'panel cpu-add-row';
      const label = document.createElement('span');
      label.textContent = 'CPUを追加:';
      cpuRow.appendChild(label);
      for (const level of CPU_LEVELS) {
        const btn = document.createElement('button');
        btn.className = 'secondary';
        btn.textContent = CPU_LEVEL_LABELS[level];
        btn.addEventListener('click', () => callbacks.onAddCpu(level));
        cpuRow.appendChild(btn);
      }
      container.appendChild(cpuRow);
    }

    const startButton = document.createElement('button');
    startButton.textContent = 'ゲームを開始する';
    startButton.disabled = room.players.length < (room.rulesVersion === 9 ? OFFICIAL_MIN_PLAYERS : room.minPlayers);
    startButton.addEventListener('click', () => {
      callbacks.onStart();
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
