
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const rooms = new Map();

const THEMES = [
  "人気の食べ物",
  "強そうな動物",
  "住んでみたい場所",
  "テンションが上がること",
  "怖いもの",
  "欲しい能力",
  "もらってうれしいプレゼント",
  "休日にやりたいこと",
  "友達になりたいキャラクター",
  "無人島に持っていきたいもの",
  "高級そうな食べ物",
  "デートで行きたい場所",
  "学校で人気がありそうな人",
  "旅行で行きたい場所",
  "人生で一度はやってみたいこと"
];

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = "";
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function uniqueNumbers(count) {
  const pool = Array.from({ length: 100 }, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

function publicState(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    theme: room.theme,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      answered: Boolean(p.answer),
      published: Boolean(p.published),
      publicAnswer: p.published ? p.answer : ""
    })),
    orderedAnswers: room.orderedAnswers,
    revealed: room.revealed,
    revealIndex: room.revealIndex ?? 0
  };
}

function emitState(room) {
  io.to(room.code).emit("roomState", publicState(room));

  for (const p of room.players) {
    io.to(p.id).emit("privateState", {
      number: p.number,
      answer: p.answer || ""
    });
  }
}

io.on("connection", (socket) => {
  socket.on("createRoom", ({ name }) => {
    const cleanName = String(name || "").trim().slice(0, 20);
    if (!cleanName) return socket.emit("errorMessage", "名前を入れてね");

    const code = makeRoomCode();
    const room = {
      code,
      hostId: socket.id,
      phase: "lobby",
      theme: "",
      players: [{ id: socket.id, name: cleanName, number: null, answer: "", published: false }],
      orderedAnswers: [],
      revealed: [],
      revealIndex: 0
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    emitState(room);
  });

  socket.on("joinRoom", ({ code, name }) => {
    const cleanCode = String(code || "").trim().toUpperCase();
    const cleanName = String(name || "").trim().slice(0, 20);
    const room = rooms.get(cleanCode);

    if (!room) return socket.emit("errorMessage", "その部屋は見つからないよ");
    if (room.phase !== "lobby") return socket.emit("errorMessage", "この部屋はもうゲーム中です");
    if (!cleanName) return socket.emit("errorMessage", "名前を入れてね");
    if (room.players.length >= 15) return socket.emit("errorMessage", "この部屋は満員です");

    room.players.push({ id: socket.id, name: cleanName, number: null, answer: "", published: false });
    socket.join(cleanCode);
    socket.data.roomCode = cleanCode;
    emitState(room);
  });

  socket.on("startGame", ({ theme }) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id) return;
    if (room.players.length < 2) return socket.emit("errorMessage", "2人以上で始めてね");

    const cleanTheme = String(theme || "").trim().slice(0, 80);
    if (!cleanTheme) return socket.emit("errorMessage", "お題を入れてね");

    const nums = uniqueNumbers(room.players.length);
    room.players.forEach((p, i) => {
      p.number = nums[i];
      p.answer = "";
      p.published = false;
    });
    room.theme = cleanTheme;
    room.phase = "answer";
    room.orderedAnswers = [];
    room.revealed = [];
    room.revealIndex = 0;
    emitState(room);
  });

  socket.on("randomTheme", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id || room.phase !== "lobby") return;
    socket.emit("randomThemeResult", {
      theme: THEMES[Math.floor(Math.random() * THEMES.length)]
    });
  });

  socket.on("submitAnswer", ({ answer }) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.phase !== "answer") return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    if (player.published) {
      return socket.emit("errorMessage", "公開後は回答を変更できません");
    }

    const clean = String(answer || "").trim().slice(0, 40);
    if (!clean) return socket.emit("errorMessage", "回答を入れてね");

    player.answer = clean;
    emitState(room);
  });

  socket.on("publishAnswer", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.phase !== "answer") return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    if (!player.answer) return socket.emit("errorMessage", "先に回答を入れてね");
    if (player.published) return;

    player.published = true;
    emitState(room);

    if (room.players.every(p => p.published)) {
      room.phase = "sort";
      room.orderedAnswers = room.players.map(p => ({
        id: p.id,
        name: p.name,
        answer: p.answer
      }));
      emitState(room);
    }
  });

  socket.on("reorderAnswers", ({ ids }) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.phase !== "sort" || room.hostId !== socket.id) return;

    const current = new Map(room.orderedAnswers.map(a => [a.id, a]));
    if (!Array.isArray(ids) || ids.length !== room.orderedAnswers.length) return;
    const next = ids.map(id => current.get(id)).filter(Boolean);
    if (next.length !== room.orderedAnswers.length) return;

    room.orderedAnswers = next;
    emitState(room);
  });

  socket.on("beginReveal", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.phase !== "sort" || room.hostId !== socket.id) return;
    room.phase = "reveal";
    room.revealed = [];
    room.revealIndex = 0;
    emitState(room);
  });

  socket.on("revealMine", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.phase !== "reveal") return;

    const current = room.orderedAnswers[room.revealIndex];
    if (!current || current.id !== socket.id) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    room.revealed.push({
      id: current.id,
      name: current.name,
      answer: current.answer,
      number: player.number
    });
    room.revealIndex += 1;
    if (room.revealIndex >= room.orderedAnswers.length) room.phase = "result";
    emitState(room);
  });

  socket.on("playAgain", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || room.hostId !== socket.id) return;

    room.players.forEach((p) => {
      p.number = null;
      p.answer = "";
      p.published = false;
    });
    room.theme = "";
    room.phase = "lobby";
    room.orderedAnswers = [];
    room.revealed = [];
    room.revealIndex = 0;
    emitState(room);
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return;

    room.players = room.players.filter(p => p.id !== socket.id);

    if (room.players.length === 0) {
      rooms.delete(code);
      return;
    }

    if (room.hostId === socket.id) {
      room.hostId = room.players[0].id;
    }

    if (room.phase !== "lobby") {
      room.orderedAnswers = room.orderedAnswers.filter(a => a.id !== socket.id);
      room.revealed = room.revealed.filter(a => a.id !== socket.id);
    }

    emitState(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`ito-online running on port ${PORT}`);
});
