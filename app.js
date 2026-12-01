// 内部データ（常に 0:東, 1:南, 2:西, 3:北 の順で保持）
let rawValues = [250, 250, 250, 250];
let mySeat = 0; // 自分がどの席か (0:東, 1:南, 2:西, 3:北)

const SEAT_NAMES = ['東家', '南家', '西家', '北家'];
const REL_LABELS = ['自分', '下家', '対面', '上家'];

let peer = null;
let isHost = false;
let hostConn = null;
let clientConns = [];
let pingInterval = null;
const PREFIX = 'mahjong-p2p-room-';

// 画面上の位置 pos (0:下, 1:右, 2:上, 3:左) に対応する実際の席番号を返す
function getSeatByPos(pos) {
  return (mySeat + pos) % 4;
}

// 他の枠の「自分にする」を押したときに卓を回転させる
function rotateToPos(pos) {
  mySeat = getSeatByPos(pos);
  renderBoard();
}

// 画面全体の再描画
function renderBoard() {
  const scores = rawValues.map(v => v * 100);

  // 合計点チェック
  const total = scores.reduce((sum, s) => sum + s, 0);
  const totalEl = document.getElementById('total-score');
  totalEl.textContent = total.toLocaleString();
  totalEl.parentElement.classList.toggle('error', total !== 100000);

  const myScore = scores[mySeat];

  // 画面の4箇所 (pos = 0:下, 1:右, 2:上, 3:左) を更新
  for (let pos = 0; pos < 4; pos++) {
    const seat = getSeatByPos(pos);
    const windEl = document.getElementById(`wind-pos-${pos}`);
    const inputEl = document.getElementById(`input-pos-${pos}`);
    const diffEl = document.getElementById(`diff-pos-${pos}`);

    windEl.textContent = `${SEAT_NAMES[seat]}（${REL_LABELS[pos]}）`;

    // 入力中のフォーカスを外さないよう値が変わったときだけ更新
    if (document.activeElement !== inputEl) {
      inputEl.value = rawValues[seat];
    }

    diffEl.classList.remove('plus', 'minus');
    if (pos === 0) {
      diffEl.textContent = '基準';
    } else {
      const diff = scores[seat] - myScore;
      if (diff > 0) {
        diffEl.textContent = `+${diff.toLocaleString()} (上)`;
        diffEl.classList.add('plus');
      } else if (diff < 0) {
        diffEl.textContent = `${diff.toLocaleString()} (下)`;
        diffEl.classList.add('minus');
      } else {
        diffEl.textContent = '±0 (同点)';
      }
    }
  }
}

// 画面上の pos 番目の枠に点数が入力されたときの処理
function onPosInput(pos) {
  const seat = getSeatByPos(pos);
  const val = Number(document.getElementById(`input-pos-${pos}`).value);
  rawValues[seat] = isNaN(val) ? 0 : val;

  renderBoard();
  syncScores(rawValues);
}

// リセット処理
function resetScores() {
  rawValues = [250, 250, 250, 250];
  renderBoard();
  syncScores(rawValues);
}

// --- P2P 同期処理（4人制限・二重接続防止版） ---

function setStatus(msg) {
  document.getElementById('p2p-status').textContent = msg;
}

// 切れている接続を掃除して、現在の合計人数（親含む）を返す
function getActiveMemberCount() {
  clientConns = clientConns.filter(c => c && (
    c.open ||
    (c.peerConnection &&
      c.peerConnection.connectionState !== 'closed' &&
      c.peerConnection.connectionState !== 'failed')
  ));
  return 1 + clientConns.length;
}

// 親機として部屋を作る
function createRoom() {
  const roomNum = document.getElementById('room-id-input').value.trim();
  if (!roomNum) return alert('部屋番号を入力してください');

  cleanupPeer();
  isHost = true;
  clientConns = [];

  peer = new Peer(PREFIX + roomNum);

  peer.on('open', () => {
    setStatus(`親機として待機中（部屋: ${roomNum} / 1/4人）`);
    startHeartbeat();
  });

  peer.on('connection', (conn) => {
    // 1. 接続が来た瞬間に定員（親1 + 子3 = 4人）をチェック
    if (getActiveMemberCount() >= 4) {
      const reject = () => {
        conn.send({ type: 'FULL' });
        setTimeout(() => conn.close(), 200);
      };
      if (conn.open) reject();
      else conn.on('open', reject);
      return;
    }

    // 2. 定員内なら即リストに登録してカウントを増やす
    clientConns.push(conn);
    setStatus(`部屋 ${roomNum} 接続中（${getActiveMemberCount()}/4人）`);

    const onReady = () => {
      conn.send({ type: 'SYNC', values: rawValues });
    };
    if (conn.open) onReady();
    else conn.on('open', onReady);

    conn.on('data', (data) => {
      if (data.type === 'SYNC') {
        rawValues = data.values;
        renderBoard();
        broadcastFromHost(rawValues, conn);
      }
    });

    conn.on('close', () => {
      setStatus(`部屋 ${roomNum} 接続中（${getActiveMemberCount()}/4人）`);
    });
  });

  peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      setStatus('エラー: その部屋番号はすでに使われています');
    } else {
      setStatus(`エラー: ${err.type}`);
    }
  });
}

// 子機として部屋に参加する
function joinRoom() {
  const roomNum = document.getElementById('room-id-input').value.trim();
  if (!roomNum) return alert('部屋番号を入力してください');

  if (!isHost && hostConn && hostConn.open) {
    return alert('すでに部屋に参加しています');
  }

  cleanupPeer();
  isHost = false;

  peer = new Peer();

  peer.on('open', () => {
    setStatus('親機に接続中...');
    hostConn = peer.connect(PREFIX + roomNum);

    hostConn.on('open', () => {
      setStatus(`部屋 ${roomNum} に参加中！`);
      startHeartbeat();
    });

    hostConn.on('data', (data) => {
      if (data.type === 'SYNC') {
        rawValues = data.values;
        renderBoard();
      } else if (data.type === 'FULL') {
        alert('この部屋はすでに満員（4人）です！');
        cleanupPeer();
        setStatus('満員のため入室できませんでした');
      }
    });

    hostConn.on('close', () => {
      setStatus('親機との接続が切れました');
      stopHeartbeat();
    });
  });

  peer.on('error', (err) => {
    setStatus(`接続エラー: ${err.type}`);
  });
}

function syncScores(values) {
  if (isHost) {
    broadcastFromHost(values, null);
  } else if (hostConn && hostConn.open) {
    hostConn.send({ type: 'SYNC', values });
  }
}

function broadcastFromHost(values, excludeConn) {
  clientConns = clientConns.filter(c => c && c.open);
  clientConns.forEach(conn => {
    if (conn !== excludeConn) {
      conn.send({ type: 'SYNC', values });
    }
  });
}

// 既存接続のクリーンアップ
function cleanupPeer() {
  stopHeartbeat();
  if (hostConn) {
    hostConn.close();
    hostConn = null;
  }
  clientConns.forEach(c => c && c.close());
  clientConns = [];
  if (peer) {
    peer.destroy();
    peer = null;
  }
}

// 15秒ごとに空データを送って無通信切断を防ぐ
function startHeartbeat() {
  stopHeartbeat();
  pingInterval = setInterval(() => {
    if (isHost) {
      clientConns = clientConns.filter(c => c && c.open);
      clientConns.forEach(c => c.send({ type: 'PING' }));
    } else if (hostConn && hostConn.open) {
      hostConn.send({ type: 'PING' });
    }
  }, 15000);
}

function stopHeartbeat() {
  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }
}

// 初期描画
renderBoard();