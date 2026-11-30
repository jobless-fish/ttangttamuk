"use strict";

const PeerRoom = (() => {
  const engine = typeof module === "object" ? require("./arena.js") : Arena;
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  const label = "ttangttamuk-v2";
  const roomIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const signalingUnavailable = "초대 연결 서비스에 접속하지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
  const roomUnavailable = "방이 없습니다. 방장에게 새 초대 링크를 받아 주세요.";

  function createHostRoom(now = Date.now) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte % alphabet.length]).join("");
    const host = {};
    const clients = new Map();
    const bots = new Set();
    let game = engine.create(undefined, []);
    let started = false;
    let startedAt;
    let round = 0;

    function remove(key) {
      const client = clients.get(key);
      if (!client) return;
      clients.delete(key);
      if (game.winner !== null) return;
      engine.setSlot(game, client.id, false);
    }

    function tick() {
      const time = now();
      for (const [key, client] of clients) {
        const idle = time - client.seen;
        const player = game.players[client.id - 1];
        if (idle >= 600) {
          player.input = null;
          player.inputBoost = false;
        }
        if (key !== host && idle >= 20_000) remove(key);
      }
      if (started) engine.advance(game, time - startedAt);
    }

    function handle(key, path, data = {}) {
      if (path === "/api/join") {
        if (game.winner !== null) throw new Error("경기가 끝났습니다. 방장이 새 경기를 시작하면 다시 참가해 주세요.");
        if (clients.has(key)) throw new Error("이미 참가한 플레이어입니다.");
        const slot = game.players.find(player => !player.active);
        if (!slot) throw new Error("방이 가득 찼습니다.");
        const name = engine.playerName(data.name);
        const tint = engine.isColor(data.tint) ? data.tint : null;
        clients.set(key, { id: slot.id, tint, name, seen: now() });
        engine.setSlot(game, slot.id, true, started);
        engine.setHuman(game, slot.id, tint, name);
        return { token: code, room: code, id: slot.id };
      }
      const client = clients.get(key);
      if (!client) throw new Error("이 방에 먼저 참가해 주세요.");
      client.seen = now();
      if (path === "/api/bot") {
        if (key !== host || started) throw new Error("대기실에서 방장만 봇을 바꿀 수 있습니다.");
        engine.changeBot(game, bots, data.add === true);
        return {};
      }
      if (path === "/api/profile") {
        if (game.winner !== null) throw new Error("경기가 끝났습니다.");
        client.name = engine.playerName(data.name);
        client.tint = engine.isColor(data.tint) ? data.tint : null;
        engine.setProfile(game, client.id, client.tint, client.name);
        return {};
      }
      if (path === "/api/leave") {
        remove(key);
        return {};
      }
      if (path === "/api/start") {
        if (key !== host || (started && game.winner === null)) throw new Error("방장만 경기를 시작할 수 있습니다.");
        game = engine.create(undefined, [...bots, ...[...clients.values()].map(player => player.id)]);
        round++;
        started = true;
        startedAt = now();
        for (const { id, tint, name } of clients.values()) engine.setHuman(game, id, tint, name);
      } else if (path !== "/api/state") {
        throw new Error("지원하지 않는 요청입니다.");
      }
      const player = game.players[client.id - 1];
      player.input = engine.steer(data.direction) || (engine.steps.includes(data.direction) ? data.direction : null);
      player.inputBoost = data.boost === true;
      return {
        host: clients.get(host).id, started, round,
        game: engine.snapshot(game, data.round === round ? data.maskVersion : undefined)
      };
    }
    return { host, handle, tick, remove };
  }

  function waitUntilOpen(target, signal, timeout, message, source = target) {
    return new Promise((resolve, reject) => {
      function opened() { finish(); }
      function failed(error) {
        finish(new Error(error.type === "peer-unavailable" ? roomUnavailable : message));
      }
      function closed() { finish(new Error(message)); }
      function cancelled() { finish(signal.reason); }
      function finish(error) {
        clearTimeout(timer);
        target.off("open", opened);
        target.off("close", closed);
        target.off("error", failed);
        if (source !== target) source.off("error", failed);
        signal.removeEventListener("abort", cancelled);
        if (error) reject(error);
        else resolve();
      }
      const timer = setTimeout(closed, timeout);
      target.on("open", opened);
      target.on("close", closed);
      target.on("error", failed);
      if (source !== target) source.on("error", failed);
      signal.addEventListener("abort", cancelled, { once: true });
      if (signal.aborted) cancelled();
      else if (target.open) opened();
    });
  }

  function serveChannel(channel, room, key) {
    const timeout = setTimeout(() => channel.close(), 20_000);
    channel.once("close", () => {
      clearTimeout(timeout);
      room.remove(key);
    });
    channel.on("data", data => {
      if (typeof data !== "string" || data.length > 4096) return;
      let input;
      try { input = JSON.parse(data); } catch { return; }
      if (!input || !Number.isSafeInteger(input.id) || !input.data || typeof input.data !== "object") return;
      let reply;
      try {
        reply = { id: input.id, value: room.handle(key, input.path, input.data) };
        if (input.path === "/api/join") clearTimeout(timeout);
      }
      catch (error) { reply = { id: input.id, error: error.message }; }
      const json = JSON.stringify(reply);
      if (!channel.open || (channel.dataChannel?.bufferedAmount ?? 0) + json.length > 4_000_000) {
        channel.close();
        return;
      }
      try {
        for (let i = 0; i < json.length; i += 12000) {
          const end = i + 12000;
          channel.send((end >= json.length ? "1" : "0") + json.slice(i, end));
        }
      } catch { channel.close(); }
    });
  }

  function remoteChannel(channel) {
    let sequence = 0;
    let buffer = "";
    const requests = new Map();
    function settle(id, packet) {
      const request = requests.get(id);
      if (!request) return;
      clearTimeout(request.timer);
      requests.delete(id);
      if (packet.error) request.reject(new Error(packet.error));
      else request.resolve(packet.value);
    }
    channel.once("close", () => {
      for (const id of requests.keys()) settle(id, { error: roomUnavailable });
    });
    channel.on("data", data => {
      if (typeof data !== "string" || (data[0] !== "0" && data[0] !== "1")) return;
      buffer += data.slice(1);
      if (buffer.length > 4_000_000) { channel.close(); return; }
      if (data[0] === "0") return;
      try {
        const packet = JSON.parse(buffer);
        settle(packet.id, packet);
      } catch {
        channel.close();
      } finally { buffer = ""; }
    });
    return (path, data) => new Promise((resolve, reject) => {
      if (!channel.open) { reject(new Error(roomUnavailable)); return; }
      const id = ++sequence;
      const timer = setTimeout(() => settle(id, { error: roomUnavailable }), 6000);
      requests.set(id, { resolve, reject, timer });
      try { channel.send(JSON.stringify({ id, path, data })); }
      catch { settle(id, { error: roomUnavailable }); }
    });
  }

  function session(Peer = globalThis.peerjs?.Peer) {
    let room;
    let interval;
    let reconnectTimer;
    let peer;
    let abort;
    let remote;

    function close() {
      clearInterval(interval);
      clearTimeout(reconnectTimer);
      abort?.abort(new Error("연결을 취소했습니다."));
      const previous = peer;
      abort = peer = remote = room = null;
      previous?.destroy();
    }

    function openPeer(id) {
      close();
      if (typeof Peer !== "function") throw new Error(signalingUnavailable);
      abort = new AbortController();
      peer = new Peer("ttang-" + id, { config: { iceServers } });
      return { endpoint: peer, signal: abort.signal };
    }

    return {
      async create(data) {
        const inviteId = crypto.randomUUID();
        const { endpoint, signal } = openPeer(inviteId);
        const hosted = createHostRoom();
        const entry = hosted.handle(hosted.host, "/api/join", data);
        const connections = new Set();
        endpoint.on("connection", channel => {
          if (channel.label !== label || connections.size >= 28) { channel.close(); return; }
          connections.add(channel);
          channel.once("close", () => connections.delete(channel));
          channel.on("error", () => channel.close());
          serveChannel(channel, hosted, {});
        });
        endpoint.on("disconnected", () => {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            if (peer === endpoint && !endpoint.destroyed && endpoint.disconnected) endpoint.reconnect();
          }, 1500);
        });
        try {
          await waitUntilOpen(endpoint, signal, 12_000, signalingUnavailable);
          room = hosted;
          interval = setInterval(() => hosted.tick(), engine.tickMs);
          return { ...entry, inviteId };
        } catch (error) {
          if (peer === endpoint) close();
          throw error;
        }
      },
      async join(inviteId, data) {
        if (!roomIdPattern.test(inviteId)) throw new Error("초대 링크가 만료됐습니다. 방장에게 새 링크를 받아 주세요.");
        const { endpoint, signal } = openPeer(crypto.randomUUID());
        try {
          await waitUntilOpen(endpoint, signal, 12_000, signalingUnavailable);
          const channel = endpoint.connect("ttang-" + inviteId, { label, reliable: true, serialization: "raw" });
          if (!channel) throw new Error(roomUnavailable);
          await waitUntilOpen(channel, signal, 15_000, "방장에게 연결하지 못했습니다. 네트워크를 확인하고 다시 시도해 주세요.", endpoint);
          channel.on("error", () => channel.close());
          remote = remoteChannel(channel);
          const entry = await remote("/api/join", data);
          endpoint.disconnect();
          return entry;
        } catch (error) {
          if (peer === endpoint) close();
          throw error;
        }
      },
      request(path, data) {
        if (room) return room.handle(room.host, path, data);
        if (remote) return remote(path, data);
        throw new Error(roomUnavailable);
      },
      close
    };
  }
  return { session, createHostRoom };
})();

if (typeof module === "object") module.exports = PeerRoom;
