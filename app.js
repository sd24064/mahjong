// 内部データ（常に 0:東, 1:南, 2:西, 3:北 の順で保持）
let rawValues = [250, 250, 250, 250];
let mySeat = 0; // 自分がどの席か (0:東, 1:南, 2:西, 3:北)

const SEAT_NAMES = ['東家', '南家', '西家', '北家'];
const REL_LABELS = ['自分', '下家', '対面', '上家'];

let peer = null;
let isHost = false;
let hostConn = null;
let clientConns = [];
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

function resetScores() {
  rawValues = [250, 250, 250, 250];
  renderBoard();
  syncScores(rawValues);
}

// --- P2P 同期処理 ---

function setStatus(msg) {
  document.getElementById('p2p-status').textContent = msg;
}

function createRoom() {
  const roomNum = document.getElementById('room-id-input').value.trim();
  if (!roomNum) return alert('部屋番号を入力してください');

  if (peer) peer.destroy();
  isHost = true;
  clientConns = [];

  peer = new Peer(PREFIX + roomNum);

  peer.on('open', () => {
    setStatus(`親機として待機中（部屋番号: ${roomNum}）`);
  });

  peer.on('connection', (conn) => {
    clientConns.push(conn);
    setStatus(`接続中（参加子機: ${clientConns.length}人）`);

    conn.on('open', () => {
      conn.send({ type: 'SYNC', values: rawValues });
    });

    conn.on('data', (data) => {
      if (data.type === 'SYNC') {
        rawValues = data.values;
        renderBoard();
        broadcastFromHost(rawValues, conn);
      }
    });

    conn.on('close', () => {
      clientConns = clientConns.filter(c => c !== conn);
      setStatus(`接続中（参加子機: ${clientConns.length}人）`);
    });
  });

  peer.on('error', (err) => {
    setStatus(`エラー: ${err.type}（別の番号を試してください）`);
  });
}

function joinRoom() {
  const roomNum = document.getElementById('room-id-input').value.trim();
  if (!roomNum) return alert('部屋番号を入力してください');

  if (peer) peer.destroy();
  isHost = false;

  peer = new Peer();

  peer.on('open', () => {
    setStatus('親機に接続中...');
    hostConn = peer.connect(PREFIX + roomNum);

    hostConn.on('open', () => {
      setStatus(`部屋 ${roomNum} に参加中！`);
    });

    hostConn.on('data', (data) => {
      if (data.type === 'SYNC') {
        rawValues = data.values;
        renderBoard();
      }
    });

    hostConn.on('close', () => {
      setStatus('親機との接続が切れました');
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
  clientConns.forEach(conn => {
    if (conn !== excludeConn && conn.open) {
      conn.send({ type: 'SYNC', values });
    }
  });
}

// 初期描画
renderBoard();