const LANES = 4;
const ROWS = 9;
const PLAYER_ROW = ROWS - 1;
const STAY_LIMIT = 2;
const BASE_TICK_MS = 620;
const STORAGE_KEYS = {
  bestScore: "queue_best_score_v1",
  bestTime: "queue_best_time_v1",
  bestWave: "queue_best_wave_v1"
};

const safeStorage = (() => {
  try {
    const storage = window.localStorage;
    const probeKey = "__queue_storage_probe__";
    storage.setItem(probeKey, "1");
    storage.removeItem(probeKey);
    return storage;
  } catch (err) {
    return null;
  }
})();

const screens = {
  start: document.getElementById("startScreen"),
  game: document.getElementById("gameScreen"),
  end: document.getElementById("endScreen")
};

const boardEl = document.getElementById("board");
const toastEl = document.getElementById("toast");
const crowdMeterEl = document.getElementById("crowdMeter");
const crowdTextEl = document.getElementById("crowdText");
const buffBadgeEl = document.getElementById("buffBadge");

const startBtn = document.getElementById("startBtn");
const leftBtn = document.getElementById("leftBtn");
const rightBtn = document.getElementById("rightBtn");
const restartBtn = document.getElementById("restartBtn");
const backBtn = document.getElementById("backBtn");
const copyBtn = document.getElementById("copyBtn");

const timeValueEl = document.getElementById("timeValue");
const waveValueEl = document.getElementById("waveValue");
const scoreValueEl = document.getElementById("scoreValue");
const bestScoreGameEl = document.getElementById("bestScoreGame");

const bestScoreStartEl = document.getElementById("bestScoreStart");
const bestTimeStartEl = document.getElementById("bestTimeStart");
const bestScoreEndEl = document.getElementById("bestScoreEnd");

const endTitleEl = document.getElementById("endTitle");
const finalTimeEl = document.getElementById("finalTime");
const finalWaveEl = document.getElementById("finalWave");
const finalScoreEl = document.getElementById("finalScore");
const finalReasonEl = document.getElementById("finalReason");
const shareTextEl = document.getElementById("shareText");

const buffModalEl = document.getElementById("buffModal");
const buffOptionsEl = document.getElementById("buffOptions");
const buffCountdownEl = document.getElementById("buffCountdown");
const buffWaveTextEl = document.getElementById("buffWaveText");

const cellEls = [];

const state = {
  running: false,
  awaitingBuff: false,
  grid: [],
  playerLane: 1,
  wave: 0,
  score: 0,
  startTime: 0,
  lastTickTime: 0,
  elapsedMs: 0,
  tickTimer: null,
  movesUsedThisWave: 0,
  bonusMoves: 0,
  lastLane: 1,
  stayCount: 0,
  failReason: "",
  wasNewBest: false,
  bestScore: 0,
  bestTime: 0,
  bestWave: 0,
  buffs: {
    foresightWaves: 0,
    slowWaves: 0
  },
  buffCountdownTimer: null,
  buffChoices: []
};

const buffPool = [
  {
    id: "jump",
    name: "插队卡",
    desc: "立刻获得 2 次额外横移额度（可同一波连挪）",
    apply() {
      state.bonusMoves += 2;
      flashToast("插队卡生效：额外横移 +2");
    }
  },
  {
    id: "vision",
    name: "看透卡",
    desc: "接下来 6 波高亮预警格，提前看塌房",
    apply() {
      state.buffs.foresightWaves = Math.max(state.buffs.foresightWaves, 6);
      flashToast("看透卡生效：预警高亮 6 波");
    }
  },
  {
    id: "slow",
    name: "慢放卡",
    desc: "接下来 6 波节奏变慢，给你喘口气",
    apply() {
      state.buffs.slowWaves = Math.max(state.buffs.slowWaves, 6);
      flashToast("慢放卡生效：节奏放缓");
    }
  },
  {
    id: "clear",
    name: "清场卡",
    desc: "清除底部 3 行危险与预警格",
    apply() {
      for (let r = ROWS - 1; r >= Math.max(0, ROWS - 3); r -= 1) {
        for (let c = 0; c < LANES; c += 1) {
          state.grid[r][c] = 0;
        }
      }
      flashToast("清场卡生效：脚下压力骤减");
    }
  }
];

function initBoard() {
  boardEl.style.setProperty("--lane-count", String(LANES));
  boardEl.style.setProperty("--row-count", String(ROWS));
  boardEl.innerHTML = "";

  for (let r = 0; r < ROWS; r += 1) {
    const row = [];
    for (let c = 0; c < LANES; c += 1) {
      const cell = document.createElement("div");
      cell.className = "cell safe";
      boardEl.appendChild(cell);
      row.push(cell);
    }
    cellEls.push(row);
  }
}

function resetGrid() {
  state.grid = Array.from({ length: ROWS }, () => Array(LANES).fill(0));
}

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle("active", key === name);
  });
}

function formatTime(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function readStoredNumber(key) {
  if (!safeStorage) {
    return 0;
  }

  const value = Number(safeStorage.getItem(key) || 0);
  return Number.isFinite(value) ? value : 0;
}

function updateBestFromStorage() {
  state.bestScore = readStoredNumber(STORAGE_KEYS.bestScore);
  state.bestTime = readStoredNumber(STORAGE_KEYS.bestTime);
  state.bestWave = readStoredNumber(STORAGE_KEYS.bestWave);
}

function persistBest() {
  if (!safeStorage) {
    return;
  }

  try {
    safeStorage.setItem(STORAGE_KEYS.bestScore, String(state.bestScore));
    safeStorage.setItem(STORAGE_KEYS.bestTime, String(state.bestTime));
    safeStorage.setItem(STORAGE_KEYS.bestWave, String(state.bestWave));
  } catch (err) {
    // Ignore storage write failures (private mode / quota / webview policy).
  }
}

function updateBestUi() {
  bestScoreStartEl.textContent = String(state.bestScore);
  bestTimeStartEl.textContent = formatTime(state.bestTime);
  bestScoreGameEl.textContent = String(state.bestScore);
  bestScoreEndEl.textContent = String(state.bestScore);
}

function startGame() {
  resetGrid();
  state.running = true;
  state.awaitingBuff = false;
  state.playerLane = 1;
  state.wave = 0;
  state.score = 0;
  state.startTime = Date.now();
  state.lastTickTime = state.startTime;
  state.elapsedMs = 0;
  state.movesUsedThisWave = 0;
  state.bonusMoves = 0;
  state.lastLane = 1;
  state.stayCount = 0;
  state.failReason = "";
  state.wasNewBest = false;
  state.buffs.foresightWaves = 0;
  state.buffs.slowWaves = 0;

  if (state.tickTimer) {
    clearTimeout(state.tickTimer);
  }
  if (state.buffCountdownTimer) {
    clearInterval(state.buffCountdownTimer);
  }

  buffModalEl.classList.remove("show");
  showScreen("game");
  flashToast("开局：每波最多移动一次，别站死一列");
  renderAll();
  loop();
}

function loop() {
  if (!state.running) {
    return;
  }

  const tickMs = currentTickMs();
  state.tickTimer = setTimeout(() => {
    if (state.running && !state.awaitingBuff) {
      runWave();
    }
    loop();
  }, tickMs);
}

function currentTickMs() {
  return BASE_TICK_MS + (state.buffs.slowWaves > 0 ? 240 : 0);
}

function runWave() {
  state.wave += 1;
  state.movesUsedThisWave = 0;

  transformWarnings();
  shiftDown();
  spawnTopRow();

  updateStayRisk();

  const playerCell = state.grid[PLAYER_ROW][state.playerLane];
  if (playerCell === 2) {
    failGame("被突发尴尬事件贴脸，原地社死。", "贴脸翻车");
    return;
  }

  if (state.stayCount >= STAY_LIMIT) {
    failGame("你在同一列停太久，被围观值拉满。", "围观拉满");
    return;
  }

  if (state.buffs.foresightWaves > 0) {
    state.buffs.foresightWaves -= 1;
  }
  if (state.buffs.slowWaves > 0) {
    state.buffs.slowWaves -= 1;
  }

  state.elapsedMs = Date.now() - state.startTime;
  state.score = state.wave * 12 + Math.floor(state.elapsedMs / 180);

  renderAll();

  if (state.wave % 5 === 0) {
    openBuffModal();
  }
}

function transformWarnings() {
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < LANES; c += 1) {
      if (state.grid[r][c] === 1) {
        state.grid[r][c] = 2;
      }
    }
  }
}

function shiftDown() {
  for (let r = ROWS - 1; r > 0; r -= 1) {
    state.grid[r] = state.grid[r - 1].slice();
  }
}

function spawnTopRow() {
  const dangerChance = Math.min(0.14 + state.wave * 0.0024, 0.28);
  const warningChance = Math.min(0.18 + state.wave * 0.0018, 0.3);
  const row = Array(LANES).fill(0);

  for (let c = 0; c < LANES; c += 1) {
    const roll = Math.random();
    if (roll < dangerChance) {
      row[c] = 2;
    } else if (roll < dangerChance + warningChance) {
      row[c] = 1;
    }
  }

  if (row.every((cell) => cell !== 0)) {
    row[Math.floor(Math.random() * LANES)] = 0;
  }

  state.grid[0] = row;
}

function updateStayRisk() {
  if (state.playerLane === state.lastLane) {
    state.stayCount += 1;
  } else {
    state.stayCount = 0;
    state.lastLane = state.playerLane;
  }
}

function movePlayer(dir) {
  if (!state.running || state.awaitingBuff) {
    return;
  }

  const nextLane = state.playerLane + dir;
  if (nextLane < 0 || nextLane >= LANES) {
    flashToast("已经挪不动了");
    return;
  }

  const canBaseMove = state.movesUsedThisWave < 1;
  const canBonusMove = state.bonusMoves > 0;

  if (!canBaseMove && !canBonusMove) {
    flashToast("本波已移动，等下一波");
    return;
  }

  if (canBaseMove) {
    state.movesUsedThisWave += 1;
  } else {
    state.bonusMoves -= 1;
  }

  state.playerLane = nextLane;
  renderBoard();
  updateControls();

  if (navigator.vibrate) {
    navigator.vibrate(12);
  }
}

function failGame(reason, shortReason) {
  state.running = false;
  state.failReason = reason;
  clearTimeout(state.tickTimer);
  clearInterval(state.buffCountdownTimer);
  buffModalEl.classList.remove("show");

  state.elapsedMs = Date.now() - state.startTime;
  state.score = Math.max(state.score, state.wave * 12 + Math.floor(state.elapsedMs / 180));

  state.wasNewBest = state.score > state.bestScore;
  if (state.score > state.bestScore) {
    state.bestScore = state.score;
  }
  if (state.elapsedMs > state.bestTime) {
    state.bestTime = state.elapsedMs;
  }
  if (state.wave > state.bestWave) {
    state.bestWave = state.wave;
  }

  persistBest();
  updateBestUi();

  boardEl.classList.add("shake");
  setTimeout(() => boardEl.classList.remove("shake"), 420);

  const title = titleByTime(state.elapsedMs);
  const shareText = buildShareText(shortReason);

  endTitleEl.textContent = title;
  finalTimeEl.textContent = formatTime(state.elapsedMs);
  finalWaveEl.textContent = String(state.wave);
  finalScoreEl.textContent = String(state.score);
  finalReasonEl.textContent = reason;
  shareTextEl.value = shareText;

  showScreen("end");
}

function titleByTime(ms) {
  const sec = ms / 1000;
  if (sec < 15) {
    return "地铁门磁吸体质";
  }
  if (sec < 25) {
    return "站台边缘试探员";
  }
  if (sec < 35) {
    return "人群缝隙求生者";
  }
  if (sec < 50) {
    return "排队秩序监督员";
  }
  return "早高峰人类观察大师";
}

function buildShareText(shortReason) {
  const sec = (state.elapsedMs / 1000).toFixed(1);
  const title = titleByTime(state.elapsedMs);
  const tail = state.wasNewBest ? "这把直接刷新历史。" : "再来一把我还能苟更久。";

  return `我在《排队别乱动：社死高峰》撑了 ${sec}s（第 ${state.wave} 波），得分 ${state.score}，${shortReason}。\n称号：${title}。${tail}`;
}

function renderHud() {
  timeValueEl.textContent = formatTime(state.elapsedMs);
  waveValueEl.textContent = String(state.wave);
  scoreValueEl.textContent = String(state.score);

  const ratio = Math.min(state.stayCount / STAY_LIMIT, 1);
  crowdMeterEl.style.width = `${ratio * 100}%`;
  crowdTextEl.textContent = `${state.stayCount}/${STAY_LIMIT}`;

  const buffs = [];
  if (state.buffs.foresightWaves > 0) {
    buffs.push(`看透${state.buffs.foresightWaves}`);
  }
  if (state.buffs.slowWaves > 0) {
    buffs.push(`慢放${state.buffs.slowWaves}`);
  }
  if (state.bonusMoves > 0) {
    buffs.push(`插队${state.bonusMoves}`);
  }
  buffBadgeEl.textContent = buffs.length ? `状态：${buffs.join(" · ")}` : "状态：无";
}

function renderBoard() {
  const revealWarning = state.buffs.foresightWaves > 0;

  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < LANES; c += 1) {
      const cellType = state.grid[r][c];
      const cellEl = cellEls[r][c];
      cellEl.className = "cell";

      if (cellType === 2) {
        cellEl.classList.add("danger");
      } else if (cellType === 1) {
        cellEl.classList.add("warning");
        if (revealWarning) {
          cellEl.classList.add("revealed");
        }
      } else {
        cellEl.classList.add("safe");
      }

      if (r === PLAYER_ROW && c === state.playerLane) {
        cellEl.classList.add("player");
        if (state.stayCount >= STAY_LIMIT - 1) {
          cellEl.classList.add("crowd");
        }
      }
    }
  }
}

function renderAll() {
  renderHud();
  renderBoard();
  updateControls();
}

function updateControls() {
  if (!state.running || state.awaitingBuff) {
    leftBtn.disabled = true;
    rightBtn.disabled = true;
    return;
  }

  leftBtn.disabled = state.playerLane <= 0;
  rightBtn.disabled = state.playerLane >= LANES - 1;
}

function flashToast(message) {
  toastEl.textContent = message;
}

function openBuffModal() {
  state.awaitingBuff = true;
  buffWaveTextEl.textContent = String(state.wave);

  state.buffChoices = randomChoices(buffPool, 3);
  buffOptionsEl.innerHTML = "";

  state.buffChoices.forEach((buff, index) => {
    const btn = document.createElement("button");
    btn.className = "buff-item";
    btn.type = "button";
    btn.innerHTML = `<strong>${index + 1}. ${buff.name}</strong><span>${buff.desc}</span>`;
    bindPress(btn, () => chooseBuff(buff.id));
    buffOptionsEl.appendChild(btn);
  });

  buffModalEl.classList.add("show");
  buffModalEl.setAttribute("aria-hidden", "false");

  let countdown = 4;
  buffCountdownEl.textContent = String(countdown);

  clearInterval(state.buffCountdownTimer);
  state.buffCountdownTimer = setInterval(() => {
    countdown -= 1;
    buffCountdownEl.textContent = String(Math.max(countdown, 0));

    if (countdown <= 0) {
      chooseBuff(state.buffChoices[0].id);
    }
  }, 1000);
}

function chooseBuff(buffId) {
  if (!state.awaitingBuff) {
    return;
  }

  clearInterval(state.buffCountdownTimer);

  const selected = state.buffChoices.find((b) => b.id === buffId) || state.buffChoices[0];
  if (selected) {
    selected.apply();
  }

  state.awaitingBuff = false;
  buffModalEl.classList.remove("show");
  buffModalEl.setAttribute("aria-hidden", "true");
  renderAll();
}

function randomChoices(arr, count) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

async function copyShareText() {
  const content = shareTextEl.value.trim();
  if (!content) {
    return;
  }

  try {
    await navigator.clipboard.writeText(content);
    flashToast("战绩文案已复制，快去群里发");
  } catch (err) {
    shareTextEl.focus();
    shareTextEl.select();
    document.execCommand("copy");
    flashToast("战绩文案已复制");
  }
}

function bindPress(el, handler) {
  let lastTouchTime = 0;

  el.addEventListener(
    "touchend",
    (event) => {
      event.preventDefault();
      lastTouchTime = Date.now();
      handler(event);
    },
    { passive: false }
  );

  el.addEventListener("click", (event) => {
    if (Date.now() - lastTouchTime < 450) {
      return;
    }
    handler(event);
  });
}

function bindEvents() {
  bindPress(startBtn, startGame);
  bindPress(restartBtn, startGame);
  bindPress(backBtn, () => {
    showScreen("start");
    updateBestUi();
  });

  bindPress(leftBtn, () => movePlayer(-1));
  bindPress(rightBtn, () => movePlayer(1));
  bindPress(copyBtn, copyShareText);

  window.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") {
      event.preventDefault();
      movePlayer(-1);
    }
    if (event.key === "ArrowRight" || event.key.toLowerCase() === "d") {
      event.preventDefault();
      movePlayer(1);
    }
    if (state.awaitingBuff && ["1", "2", "3"].includes(event.key)) {
      const idx = Number(event.key) - 1;
      const buff = state.buffChoices[idx];
      if (buff) {
        chooseBuff(buff.id);
      }
    }
  });
}

function init() {
  resetGrid();
  updateBestFromStorage();
  updateBestUi();
  initBoard();
  bindEvents();
  renderAll();
  showScreen("start");
}

init();
