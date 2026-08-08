
const socket = io();

let room = null;
let privateState = { number: null, answer: "" };
let localOrder = [];

const $ = id => document.getElementById(id);

const home = $("home");
const game = $("game");
const message = $("message");

function showMessage(text = "") {
  message.textContent = text;
}

function isHost() {
  return room && room.hostId === socket.id;
}

function showOnly(panelId) {
  ["lobbyPanel", "answerPanel", "sortPanel", "revealPanel", "resultPanel"].forEach(id => {
    $(id).classList.toggle("hidden", id !== panelId);
  });
}

$("createBtn").onclick = () => {
  showMessage();
  socket.emit("createRoom", { name: $("nameInput").value });
};

$("joinBtn").onclick = () => {
  showMessage();
  socket.emit("joinRoom", {
    name: $("nameInput").value,
    code: $("codeInput").value
  });
};

$("startBtn").onclick = () => {
  socket.emit("startGame", { theme: $("themeInput").value });
};

$("randomThemeBtn").onclick = () => {
  socket.emit("randomTheme");
};

$("numberBtn").onclick = () => {
  $("numberBox").textContent = privateState.number ?? "?";
  $("numberBox").classList.toggle("hidden");
  $("numberBtn").textContent =
    $("numberBox").classList.contains("hidden") ? "自分の数字を見る" : "数字を隠す";
};

$("answerBtn").onclick = () => {
  socket.emit("submitAnswer", { answer: $("answerInput").value });
};

$("publishAnswerBtn").onclick = () => {
  socket.emit("publishAnswer");
};

$("revealBtn").onclick = () => socket.emit("beginReveal");
$("revealMineBtn").onclick = () => socket.emit("revealMine");
$("againBtn").onclick = () => socket.emit("playAgain");

socket.on("errorMessage", showMessage);

socket.on("randomThemeResult", ({ theme }) => {
  $("themeInput").value = theme || "";
});

socket.on("privateState", state => {
  privateState = state;
  if (room?.phase === "answer") {
    $("answerInput").value = state.answer || "";
  }
});

socket.on("roomState", state => {
  room = state;
  home.classList.add("hidden");
  game.classList.remove("hidden");
  $("roomCode").textContent = state.code;
  render();
});

function render() {
  showMessage();

  if (room.phase === "lobby") renderLobby();
  if (room.phase === "answer") renderAnswer();
  if (room.phase === "sort") renderSort();
  if (room.phase === "reveal") renderReveal();
  if (room.phase === "result") renderResult();
}

function renderLobby() {
  showOnly("lobbyPanel");

  if (isHost()) $("themeInput").value = "";
  $("playerCount").textContent = `${room.players.length} / 15`;

  $("playerList").innerHTML = room.players
    .map(p => `<div class="player">${escapeHtml(p.name)}${p.id === room.hostId ? " 👑" : ""}</div>`)
    .join("");

  $("startBtn").classList.toggle("hidden", !isHost());
  $("themeSetup").classList.toggle("hidden", !isHost());
  $("hostWaiting").classList.toggle("hidden", isHost());
}

function renderAnswer() {
  showOnly("answerPanel");
  $("themeText").textContent = room.theme;

  $("numberBox").classList.add("hidden");
  $("numberBtn").textContent = "自分の数字を見る";

  const me = room.players.find(p => p.id === socket.id);
  const published = Boolean(me?.published);

  $("answerInput").value = privateState.answer || "";
  $("answerInput").disabled = published;
  $("answerBtn").disabled = published;
  $("answerBtn").textContent = privateState.answer ? "回答を保存し直す" : "回答を保存";

  $("publishAnswerBtn").disabled = !privateState.answer || published;
  $("publishAnswerBtn").textContent = published ? "回答公開済み" : "自分の回答を公開！";

  const publishedPlayers = room.players.filter(p => p.published);
  $("publishedAnswers").innerHTML = publishedPlayers.length
    ? `<div class="theme-label">公開された回答</div>` +
      publishedPlayers.map(p => `
        <div class="publishedCard">
          <strong>${escapeHtml(p.publicAnswer)}</strong>
          <span>${escapeHtml(p.name)}</span>
        </div>
      `).join("")
    : `<p class="hint">まだ公開された回答はありません</p>`;

  $("answerStatus").innerHTML = room.players
    .map(p => `
      <div class="statusRow">
        <span>${escapeHtml(p.name)}</span>
        <strong>${
          p.published ? "公開済み" :
          p.answered ? "回答済み・公開待ち" :
          "考え中…"
        }</strong>
      </div>
    `).join("");
}

function renderSort() {
  showOnly("sortPanel");
  $("sortTheme").textContent = room.theme;

  localOrder = room.orderedAnswers.map(x => ({ ...x }));
  drawSortList();

  $("revealBtn").classList.toggle("hidden", !isHost());
  $("sortHint").textContent = isHost()
    ? "ドラッグ、または↑↓で並べ替えできます"
    : "ホストが並べ替えています";
}

function drawSortList() {
  const list = $("sortList");
  list.innerHTML = "";

  localOrder.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "sortItem";
    row.draggable = isHost();
    row.dataset.id = item.id;

    row.innerHTML = `
      <div class="drag">${isHost() ? "☰" : index + 1}</div>
      <div class="sortText">
        <strong>${escapeHtml(item.answer)}</strong>
        <span>${escapeHtml(item.name)}</span>
      </div>
      <div class="moveBtns">
        <button data-move="-1" ${!isHost() || index === 0 ? "disabled" : ""}>↑</button>
        <button data-move="1" ${!isHost() || index === localOrder.length - 1 ? "disabled" : ""}>↓</button>
      </div>
    `;

    if (isHost()) {
      row.addEventListener("dragstart", () => row.classList.add("dragging"));
      row.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        syncDomOrder();
      });

      row.querySelectorAll("[data-move]").forEach(btn => {
        btn.onclick = () => {
          const dir = Number(btn.dataset.move);
          const next = index + dir;
          [localOrder[index], localOrder[next]] = [localOrder[next], localOrder[index]];
          emitOrder();
          drawSortList();
        };
      });
    }

    list.appendChild(row);
  });

  if (isHost()) {
    list.ondragover = e => {
      e.preventDefault();
      const dragging = list.querySelector(".dragging");
      if (!dragging) return;
      const after = getDragAfterElement(list, e.clientY);
      if (after == null) list.appendChild(dragging);
      else list.insertBefore(dragging, after);
    };
  }
}

function getDragAfterElement(container, y) {
  const els = [...container.querySelectorAll(".sortItem:not(.dragging)")];
  return els.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) {
      return { offset, element: child };
    }
    return closest;
  }, { offset: Number.NEGATIVE_INFINITY }).element;
}

function syncDomOrder() {
  const ids = [...$("sortList").querySelectorAll(".sortItem")].map(el => el.dataset.id);
  const map = new Map(localOrder.map(x => [x.id, x]));
  localOrder = ids.map(id => map.get(id));
  emitOrder();
  drawSortList();
}

function emitOrder() {
  socket.emit("reorderAnswers", { ids: localOrder.map(x => x.id) });
}


function renderReveal() {
  showOnly("revealPanel");
  $("revealTheme").textContent = room.theme;

  const revealedMap = new Map(room.revealed.map(x => [x.id, x]));
  const current = room.orderedAnswers[room.revealIndex];

  $("revealList").innerHTML = room.orderedAnswers.map(item => {
    const opened = revealedMap.get(item.id);
    const isCurrent = current && current.id === item.id;
    return `
      <div class="revealItem ${isCurrent ? "currentReveal" : ""}">
        <div class="revealNumber">${opened ? opened.number : "?"}</div>
        <div>
          <strong>${escapeHtml(item.answer)}</strong><br>
          <span>${escapeHtml(item.name)}</span>
        </div>
      </div>
    `;
  }).join("");

  const myTurn = current && current.id === socket.id;
  $("revealMineBtn").classList.toggle("hidden", !myTurn);

  if (!current) $("revealWaiting").textContent = "";
  else if (myTurn) $("revealWaiting").textContent = "あなたの番です！";
  else $("revealWaiting").textContent = `${current.name}さんの公開を待っています…`;
}

function renderResult() {
  showOnly("resultPanel");
  $("resultTheme").textContent = room.theme;

  $("resultList").innerHTML = room.revealed.map(item => `
    <div class="resultItem">
      <div class="resultNum">${item.number}</div>
      <div>
        <strong>${escapeHtml(item.answer)}</strong><br>
        <span>${escapeHtml(item.name)}</span>
      </div>
    </div>
  `).join("");

  $("againBtn").classList.toggle("hidden", !isHost());
  $("againHint").classList.toggle("hidden", isHost());
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
