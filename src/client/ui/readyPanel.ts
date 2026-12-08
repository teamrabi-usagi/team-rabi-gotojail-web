/**
 * 「全員が押したら次へ進む」確認欄。ラウンド結果(ジャッジ)と結果発表(次のゲームへ)で同じ見た目・作法にそろえる。
 * 押した人・待っている人・切断中で待たない人を、座席順に1人ずつ表示する。
 */

export interface ReadyPanelOptions {
  /** 座席順のplayerId。 */
  readonly playerIds: readonly string[];
  readonly readyIds: readonly string[];
  /** 切断中のplayerId(サーバーは待たないので「押した」扱いで表示する)。 */
  readonly disconnectedIds: ReadonlySet<string>;
  readonly selfPlayerId: string;
  readonly names: ReadonlyMap<string, string>;
  readonly buttonLabel: string;
  /** 全員が揃ったら何が起きるか(例: 「次のラウンドのチャンス差し込みへ進みます」)。 */
  readonly whenAllReady: string;
  readonly onReady: () => void;
}

function nameFor(names: ReadonlyMap<string, string>, playerId: string): string {
  return names.get(playerId) ?? '(不明なプレイヤー)';
}

export function buildReadyPanel(options: ReadyPanelOptions): HTMLElement {
  const { playerIds, readyIds, disconnectedIds, selfPlayerId, names } = options;
  const panel = document.createElement('div');
  panel.className = 'ready-panel';

  const selfReady = readyIds.includes(selfPlayerId);
  const button = document.createElement('button');
  button.className = 'ready-panel-button';
  button.textContent = selfReady ? '他のプレイヤーを待っています…' : options.buttonLabel;
  button.disabled = selfReady;
  button.addEventListener('click', () => options.onReady());
  panel.appendChild(button);

  const doneCount = playerIds.filter((id) => readyIds.includes(id) || disconnectedIds.has(id)).length;
  const summary = document.createElement('div');
  summary.className = 'ready-panel-summary';
  summary.textContent = `確認 ${doneCount} / ${playerIds.length}人 — 全員そろうと${options.whenAllReady}`;
  panel.appendChild(summary);

  const list = document.createElement('ul');
  list.className = 'ready-panel-list';
  for (const id of playerIds) {
    const ready = readyIds.includes(id);
    const away = !ready && disconnectedIds.has(id);
    const item = document.createElement('li');
    item.className = `ready-chip ${ready ? 'ready-chip--ready' : away ? 'ready-chip--away' : 'ready-chip--waiting'}`;
    const who = id === selfPlayerId ? 'あなた' : nameFor(names, id);
    item.textContent = ready ? `✓ ${who}` : away ? `${who}(切断中・待ちません)` : `⏳ ${who}`;
    list.appendChild(item);
  }
  panel.appendChild(list);

  return panel;
}
