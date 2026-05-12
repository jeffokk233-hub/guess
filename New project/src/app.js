const targetWord = "海边";

const presetScores = new Map([
  ["沙滩", 93.4],
  ["海浪", 88.7],
  ["贝壳", 82.1],
  ["夏天", 74.8],
  ["度假", 69.3],
  ["阳光", 64.6],
  ["冲浪", 61.5],
  ["海鸥", 58.8],
  ["椰子", 52.2],
  ["夕阳", 48.6],
  ["码头", 41.7],
  ["海鲜", 37.9],
  ["蓝色", 31.4],
  ["海水", 86.2],
  ["礁石", 56.1],
  ["风景", 33.8]
]);

const players = [
  { id: 1, name: "糯米鸭", avatar: "🐤", badge: "已作答", badgeType: "done", guess: "司空震", score: 57.1 },
  { id: 2, name: "橘座", avatar: "🐱", badge: "已作答", badgeType: "done", guess: "沙滩", score: 93.4 },
  { id: 3, name: "Momo", avatar: "👩", badge: "已作答", badgeType: "done", guess: "夏天", score: 74.8 },
  { id: 4, name: "阿泽", avatar: "😎", badge: "已作答", badgeType: "done", guess: "阳光", score: 64.6 },
  { id: 5, name: "奶桃", avatar: "👶", badge: "已作答", badgeType: "done", guess: "ikun", score: 12.8 },
  { id: 6, name: "红豆", avatar: "💃", badge: "已作答", badgeType: "done", guess: "王者", score: 49.5 },
  { id: 7, name: "晚晚", avatar: "🙈", badge: "已作答", badgeType: "done", guess: "海鸥", score: 58.8 },
  { id: 8, name: "我", avatar: "🙂", badge: "等待中", badgeType: "waiting", guess: "输入你的猜测", score: null, isUser: true }
];

const seededBestPlayer = players
  .filter((player) => player.score !== null && player.score !== undefined)
  .reduce((best, player) => {
    if (!best || player.score > best.score) return player;
    return best;
  }, null);

const state = {
  bestGuess: seededBestPlayer?.guess ?? "--",
  bestScore: seededBestPlayer?.score ?? 0,
  rounds: 0,
  solved: false,
  winnerId: null,
  history: []
};

const wordDisplay = document.getElementById("wordDisplay");
const wordHint = document.getElementById("wordHint");
const bestGuessText = document.getElementById("bestGuessText");
const bestScoreText = document.getElementById("bestScoreText");
const roundCountText = document.getElementById("roundCountText");
const guessForm = document.getElementById("guessForm");
const guessInput = document.getElementById("guessInput");
const guessButton = document.getElementById("guessButton");
const playersGrid = document.getElementById("playersGrid");
const toast = document.getElementById("toast");

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalize(text) {
  return text.trim().replace(/\s+/g, "");
}

function fallbackScore(guess) {
  if (!guess) return 0;

  let score = 8 + Math.min(guess.length * 6.2, 18);
  const targetChars = [...targetWord];

  for (const char of guess) {
    if (targetChars.includes(char)) {
      score += 28;
    }
  }

  if (guess.includes("海")) score += 18;
  if (guess.includes("边")) score += 18;
  if (guess.includes("水") || guess.includes("沙")) score += 10;
  if (guess.includes("天") || guess.includes("风")) score += 6;

  return clamp(Number(score.toFixed(1)), 6.4, 96.2);
}

function scoreGuess(rawGuess) {
  const guess = normalize(rawGuess);

  if (!guess) {
    return { guess, score: 0, matched: false };
  }

  if (guess === targetWord) {
    return { guess, score: 100, matched: true };
  }

  const preset = presetScores.get(guess);
  return {
    guess,
    score: preset ?? fallbackScore(guess),
    matched: false
  };
}

function formatScore(score) {
  if (score === null || score === undefined) return "--";
  return `${score.toFixed(1)}%相关`;
}

function countAnsweredPlayers() {
  return players.filter((player) => player.badgeType !== "waiting").length;
}

function renderWord() {
  wordDisplay.textContent = state.solved ? targetWord : "词语已隐藏";
  wordDisplay.classList.toggle("revealed", state.solved);
  wordHint.textContent = state.solved ? "本轮答案已揭晓" : "猜中前不会显示答案";
}

function renderSummary() {
  bestGuessText.textContent = state.bestGuess;
  bestScoreText.textContent = `${state.bestScore.toFixed(1)}%`;
  roundCountText.textContent = `已猜 ${countAnsweredPlayers()} 轮`;
}

function renderPlayers() {
  playersGrid.innerHTML = "";

  players.forEach((player) => {
    const card = document.createElement("article");
    card.className = `player-card${player.isUser ? " is-user" : ""}${state.winnerId === player.id ? " is-winner" : ""}`;

    card.innerHTML = `
      <div class="player-meta">
        <div class="player-rank">${player.id}</div>
        <div class="player-avatar" aria-hidden="true">${player.avatar}</div>
        <div class="player-badge ${player.badgeType}">${player.badge}</div>
      </div>
      <div class="guess-card">
        <div class="guess-name">${player.name}</div>
        <div class="guess-word">${player.guess}</div>
        <div class="guess-score">${formatScore(player.score)}</div>
      </div>
    `;

    playersGrid.appendChild(card);
  });
}

function setToast(message, isWin = false) {
  toast.textContent = message;
  toast.classList.toggle("win", isWin);
}

function updateBestGuess(guess, score) {
  if (score >= state.bestScore) {
    state.bestGuess = guess;
    state.bestScore = score;
  }
}

function handleSolved(userPlayer, guess) {
  state.solved = true;
  state.winnerId = userPlayer.id;
  state.bestGuess = guess;
  state.bestScore = 100;
  userPlayer.badge = "获胜";
  userPlayer.badgeType = "winner";
  userPlayer.guess = guess;
  userPlayer.score = 100;
  guessInput.disabled = true;
  guessButton.disabled = true;
  setToast(`恭喜你猜中了答案：${targetWord}`, true);
}

function submitGuess(rawGuess) {
  if (state.solved) return;

  const { guess, score, matched } = scoreGuess(rawGuess);

  if (!guess) {
    setToast("先输入一个词再试试");
    return;
  }

  const userPlayer = players.find((player) => player.isUser);
  state.history.unshift({ guess, score, matched });
  state.history = state.history.slice(0, 10);
  userPlayer.guess = guess;
  userPlayer.score = score;
  userPlayer.badge = matched ? "获胜" : "已作答";
  userPlayer.badgeType = matched ? "winner" : "done";

  if (matched) {
    handleSolved(userPlayer, guess);
  } else {
    updateBestGuess(guess, score);
    setToast(`你猜了“${guess}”，当前相关度 ${score.toFixed(1)}%`);
  }

  renderWord();
  renderSummary();
  renderPlayers();
  guessInput.value = "";
}

guessForm.addEventListener("submit", (event) => {
  event.preventDefault();
  submitGuess(guessInput.value);
});

renderWord();
renderSummary();
renderPlayers();
setToast("轮到你猜了，试着输入一个你觉得最接近的词");
