"use strict";

const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { networkInterfaces } = require("node:os");
const { randomInt, randomUUID } = require("node:crypto");
const { join } = require("node:path");
const Arena = require("./arena.js");

const files = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/arena.js", ["arena.js", "text/javascript; charset=utf-8"]],
  ["/peer-room.js", ["peer-room.js", "text/javascript; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/explosion-fx.js", ["explosion-fx.js", "text/javascript; charset=utf-8"]],
  ["/music.js", ["music.js", "text/javascript; charset=utf-8"]],
  ["/assets/raven.js", ["assets/raven.js", "text/javascript; charset=utf-8"]],
  ["/assets/teal-spritesheet_8dir.png", ["assets/teal-spritesheet_8dir.png", "image/png"]],
  ["/assets/pixel-button.png", ["assets/pixel-button.png", "image/png"]],
  ["/assets/MulmaruMono.woff2", ["assets/MulmaruMono.woff2", "font/woff2"]],
  ["/assets/background.jpg", ["assets/background.jpg", "image/jpeg"]],
  ["/assets/bgm-loop.mp3", ["assets/bgm-loop.mp3", "audio/mpeg"]]
]);
const rooms = new Map();
const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function createRoom() {
  let id;
  do {
    id = Array.from({ length: 6 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join("");
  } while (rooms.has(id));
  const room = { id, hostToken: randomUUID(), clients: new Map(), bots: new Set(), game: Arena.create(undefined, []), started: false, startedAt: 0, round: 0 };
  rooms.set(room.id, room);
  return room;
}

function lanAddress() {
  const interfaces = Object.entries(networkInterfaces());
  const preferred = interfaces.filter(([name]) => !/virtual|vethernet|loopback|wsl|docker/i.test(name));
  return [...preferred, ...interfaces].flatMap(([, addresses]) => addresses || [])
    .find(address => address.family === "IPv4" && !address.internal)?.address;
}

function reply(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let data = "";
  for await (const chunk of request) {
    data += chunk.toString();
    if (data.length > 2048) throw new Error("Request too large");
  }
  const body = JSON.parse(data);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
  return body;
}

function refreshRoom(room) {
  const { clients, game } = room;
  const host = clients.get(room.hostToken);
  if (!host || Date.now() - host.seen >= 20_000) {
    rooms.delete(room.id);
    return;
  }
  for (const [token, client] of clients) {
    const idleMs = Date.now() - client.seen;
    const player = game.players[client.id - 1];
    if (idleMs < 600) continue;
    player.input = null;
    player.inputBoost = false;
    if (idleMs < 20_000) continue;
    clients.delete(token);
    if (game.winner === null) Arena.setSlot(game, client.id, false);
  }
}

setInterval(() => {
  for (const room of rooms.values()) {
    refreshRoom(room);
    if (rooms.has(room.id) && room.started) Arena.advance(room.game, performance.now() - room.startedAt);
  }
}, Arena.tickMs);

createServer(async (request, response) => {
  const path = request.url?.split("?")[0];
  try {
    if (request.method === "GET" && files.has(path)) {
      const [file, type] = files.get(path);
      const content = await readFile(join(__dirname, file));
      response.writeHead(200, { "Content-Type": type });
      response.end(content);
      return;
    }

    if (request.method === "POST" && ["/api/create", "/api/join", "/api/state", "/api/leave", "/api/start", "/api/profile", "/api/bot"].includes(path)) {
      const body = await readBody(request);
      const creating = path === "/api/create";
      const { remoteAddress, localAddress } = request.socket;
      if (creating && remoteAddress !== localAddress && !["127.0.0.1", "::1"].includes(remoteAddress)) {
        return reply(response, 403, { error: "방을 만들 PC에서 서버를 실행하고 그 PC의 localhost 주소로 접속하세요." });
      }
      const code = typeof body.room === "string" ? body.room.trim().toUpperCase() : "";
      const room = creating ? createRoom() : rooms.get(code);
      if (!room) return reply(response, 404, { error: "방이 없습니다. 방장에게 새 초대 링크를 받아 주세요." });
      const { clients } = room;
      if (path === "/api/create" || path === "/api/join") {
        if (room.game.winner !== null) return reply(response, 409, { error: "경기가 끝났습니다. 방장이 새 경기를 시작하면 다시 참가해 주세요." });
        const slot = room.game.players.find(player => !player.active && player.id === body.slot)
          || room.game.players.find(player => !player.active);
        if (!slot) return reply(response, 409, { error: "경기장이 가득 찼습니다." });
        const token = creating ? room.hostToken : randomUUID();
        const tint = Arena.isColor(body.tint) ? body.tint : null;
        const name = Arena.playerName(body.name);
        clients.set(token, { id: slot.id, tint, name, seen: Date.now() });
        Arena.setSlot(room.game, slot.id, true, room.started);
        Arena.setHuman(room.game, slot.id, tint, name);
        return reply(response, 200, { token, id: slot.id, room: room.id, address: lanAddress() });
      }

      const client = clients.get(body.token);
      if (!client) return reply(response, 401, { error: "경기장 연결이 만료되었습니다. 다시 입장하세요." });
      client.seen = Date.now();
      if (path === "/api/bot") {
        if (body.token !== room.hostToken || room.started) return reply(response, 403, { error: "대기실에서 방장만 봇을 바꿀 수 있습니다." });
        try { Arena.changeBot(room.game, room.bots, body.add === true); }
        catch (error) { return reply(response, 409, { error: error.message }); }
        return reply(response, 200, {});
      }
      if (path === "/api/profile") {
        if (room.game.winner !== null) return reply(response, 409, { error: "경기가 끝났습니다." });
        client.name = Arena.playerName(body.name);
        client.tint = Arena.isColor(body.tint) ? body.tint : null;
        Arena.setProfile(room.game, client.id, client.tint, client.name);
        return reply(response, 200, {});
      }
      const host = clients.get(room.hostToken).id;
      if (path === "/api/leave") {
        client.seen = 0;
        refreshRoom(room);
        return reply(response, 200, {});
      }
      if (path === "/api/start") {
        if (body.token !== room.hostToken || (room.started && room.game.winner === null)) {
          return reply(response, 403, { error: "대기실 호스트가 경기를 시작할 수 있습니다." });
        }
        room.game = Arena.create(undefined, [...room.bots, ...[...clients.values()].map(player => player.id)]);
        room.round++;
        for (const { id, tint, name } of clients.values()) Arena.setHuman(room.game, id, tint, name);
        room.started = true;
        room.startedAt = performance.now();
      }
      const player = room.game.players[client.id - 1];
      player.input = Arena.steer(body.direction) || (Arena.steps.includes(body.direction) ? body.direction : null);
      player.inputBoost = body.boost === true;
      const knownMask = body.round === room.round ? body.maskVersion : undefined;
      return reply(response, 200, { started: room.started, host, round: room.round, game: Arena.snapshot(room.game, knownMask) });
    }

    reply(response, 404, { error: "페이지를 찾을 수 없습니다." });
  } catch {
    reply(response, 400, { error: "요청을 처리할 수 없습니다." });
  }
}).listen(Number(process.argv[2] || 8080), "0.0.0.0", function () {
  const { port } = this.address();
  console.log("내 PC: http://localhost:" + port);
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const address of interfaces || []) {
      if (address.family === "IPv4" && !address.internal) console.log("같은 네트워크: http://" + address.address + ":" + port);
    }
  }
});

