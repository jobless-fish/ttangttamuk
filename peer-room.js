"use strict";

const PeerRoom = (() => {
  const engine = typeof module === "object" ? require("./arena.js") : Arena;
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  const disconnected = "방장과 연결이 끊겼습니다. 초대 링크를 다시 받아 참가하세요.";

  function createHostRoom(now = Date.now) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte % alphabet.length]).join("");
    const host = {};
    const clients = new Map();
    let game = engine.create();
    let started = false;
    let round = 0;

    function remove(key) {
      const client = clients.get(key);
      if (!client) return;
      clients.delete(key);
      const player = game.players[client.id - 1];
      player.input = null;
      player.inputBoost = false;
      player.bot = true;
      player.tint = player.color = engine.palette[client.id - 1];
    }

    function tick() {
      for (const [key, client] of clients) {
        const idle = now() - client.seen;
        const player = game.players[client.id - 1];
        if (idle >= 600) {
          player.input = null;
          player.inputBoost = false;
        }
        if (key !== host && idle >= 20_000) remove(key);
      }
      if (started) engine.advance(game);
    }

    function handle(key, path, data = {}) {
      if (path === "/api/join") {
        if (started || clients.has(key)) throw new Error("새 참가를 받을 수 없는 방입니다.");
        const used = new Set([...clients.values()].map(client => client.id));
        const slot = game.players.find(player => !used.has(player.id));
        if (!slot) throw new Error("방이 가득 찼습니다.");
        const name = engine.playerName(data.name);
        const tint = engine.isColor(data.tint) ? data.tint : null;
        clients.set(key, { id: slot.id, tint, name, seen: now() });
        engine.setHuman(game, slot.id, tint, name);
        return { token: code, room: code, id: slot.id };
      }
      const client = clients.get(key);
      if (!client) throw new Error("이 방에 먼저 참가해 주세요.");
      if (path === "/api/leave") {
        remove(key);
        return {};
      }
      if (path === "/api/start") {
        if (key !== host || (started && game.winner === null)) throw new Error("방장만 경기를 시작할 수 있습니다.");
        game = engine.create();
        round++;
        started = true;
        for (const { id, tint, name } of clients.values()) engine.setHuman(game, id, tint, name);
      } else if (path !== "/api/state") {
        throw new Error("지원하지 않는 요청입니다.");
      }
      client.seen = now();
      const player = game.players[client.id - 1];
      player.input = engine.steer(data.direction) || (engine.steps.includes(data.direction) ? data.direction : null);
      player.inputBoost = data.boost === true;
      return {
        host: clients.get(host).id, started, round,
        game: engine.snapshot(game, data.round === round ? data.maskVersion : undefined)
      };
    }
    return { host, handle, tick, remove, canInvite: () => !started && clients.size < game.players.length };
  }

  function encodeCode(id, description) {
    return btoa(JSON.stringify({ id, type: description.type, sdp: description.sdp }))
      .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  function decodeCode(code, type) {
    try {
      if (!/^[A-Za-z0-9_-]{1,48000}$/.test(code)) throw new Error();
      const value = JSON.parse(atob(code.replaceAll("-", "+").replaceAll("_", "/")));
      if (value.type !== type || !/^[0-9a-f-]{36}$/.test(value.id) ||
          typeof value.sdp !== "string" || !/^m=application /m.test(value.sdp) ||
          /^m=(?!application )/m.test(value.sdp)) throw new Error();
      return value;
    } catch {
      throw new Error("연결 코드가 올바르지 않습니다. 전체를 다시 복사해 주세요.");
    }
  }

  function waitFor(test, signals, timeout, message, signal) {
    return new Promise((resolve, reject) => {
      function check() { if (test()) finish(); }
      function cancelled() { finish(signal.reason); }
      function finish(error) {
        clearTimeout(timer);
        for (const [target, event] of signals) target.removeEventListener(event, check);
        signal.removeEventListener("abort", cancelled);
        if (error) reject(error);
        else resolve();
      }
      const timer = setTimeout(() => finish(new Error(message)), timeout);
      for (const [target, event] of signals) target.addEventListener(event, check);
      signal.addEventListener("abort", cancelled, { once: true });
      if (signal.aborted) cancelled();
      else check();
    });
  }

  function connection() {
    if (typeof RTCPeerConnection !== "function") throw new Error("이 브라우저는 직접 연결을 지원하지 않습니다.");
    const pc = new RTCPeerConnection({ iceServers });
    const abort = new AbortController();
    let channel;
    function close(error = new Error("연결을 취소했습니다.")) {
      abort.abort(error);
      pc.close();
    }
    function setChannel(value) { channel = value; }
    pc.addEventListener("datachannel", event => setChannel(event.channel));
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed") close(new Error("두 브라우저를 직접 연결할 수 없습니다. 다른 네트워크에서 다시 시도해 주세요."));
    });
    return {
      pc, close, setChannel,
      gather: async () => {
        await waitFor(() => pc.iceGatheringState === "complete", [[pc, "icegatheringstatechange"]], 9000,
          "연결 주소를 찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.", abort.signal);
        return pc.localDescription;
      },
      open: async () => {
        await waitFor(() => Boolean(channel), [[pc, "datachannel"]], 120_000, disconnected, abort.signal);
        await waitFor(() => channel.readyState === "open", [[channel, "open"]], 120_000, disconnected, abort.signal);
        return channel;
      }
    };
  }

  function serveChannel(channel, room, key) {
    channel.addEventListener("close", () => room.remove(key), { once: true });
    channel.addEventListener("message", ({ data }) => {
      if (typeof data !== "string" || data.length > 4096) return;
      let input;
      try { input = JSON.parse(data); } catch { return; }
      if (!input || !Number.isSafeInteger(input.id) || !input.data || typeof input.data !== "object") return;
      let reply;
      try { reply = { id: input.id, value: room.handle(key, input.path, input.data) }; }
      catch (error) { reply = { id: input.id, error: error.message }; }
      const json = JSON.stringify(reply);
      if (channel.readyState !== "open" || channel.bufferedAmount + json.length > 4_000_000) {
        channel.close();
        return;
      }
      for (let i = 0; i < json.length; i += 12000) {
        const end = i + 12000;
        channel.send((end >= json.length ? "1" : "0") + json.slice(i, end));
      }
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
    channel.addEventListener("close", () => {
      for (const id of requests.keys()) settle(id, { error: disconnected });
    });
    channel.addEventListener("message", ({ data }) => {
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
      if (channel.readyState !== "open") { reject(new Error(disconnected)); return; }
      const id = ++sequence;
      const timer = setTimeout(() => settle(id, { error: disconnected }), 6000);
      requests.set(id, { resolve, reject, timer });
      try { channel.send(JSON.stringify({ id, path, data })); }
      catch { settle(id, { error: disconnected }); }
    });
  }

  function session() {
    let room;
    let interval;
    let pending;
    let guest;
    let remote;
    const peers = new Set();
    function close() {
      clearInterval(interval);
      pending?.link.close();
      guest?.close();
      for (const peer of peers) peer.close();
      peers.clear();
      pending = guest = remote = room = null;
    }
    return {
      create(data) {
        close();
        room = createHostRoom();
        const entry = room.handle(room.host, "/api/join", data);
        interval = setInterval(() => room?.tick(), engine.tickMs);
        return entry;
      },
      async invite() {
        if (!room?.canInvite()) throw new Error("대기 중인 방의 빈자리에만 초대할 수 있습니다.");
        pending?.link.close();
        const link = connection();
        const id = crypto.randomUUID();
        const item = { id, link };
        pending = item;
        try {
          link.setChannel(link.pc.createDataChannel("ttangttamuk"));
          await link.pc.setLocalDescription(await link.pc.createOffer());
          return encodeCode(id, await link.gather());
        } catch (error) {
          link.close();
          if (pending === item) pending = null;
          throw error;
        }
      },
      async accept(code) {
        const answer = decodeCode(code, "answer");
        const item = pending;
        if (!item || item.id !== answer.id) throw new Error("현재 초대 링크에 대한 응답 코드인지 확인해 주세요.");
        const { link } = item;
        const currentRoom = room;
        try {
          await link.pc.setRemoteDescription(answer);
          const channel = await link.open();
          const key = {};
          serveChannel(channel, currentRoom, key);
          peers.add(link);
          channel.addEventListener("close", () => { peers.delete(link); link.close(); }, { once: true });
        } catch (error) {
          link.close();
          throw error;
        } finally {
          if (pending === item) pending = null;
        }
      },
      async join(code, data, showAnswer) {
        close();
        const offer = decodeCode(code, "offer");
        const link = connection();
        guest = link;
        try {
          await link.pc.setRemoteDescription(offer);
          await link.pc.setLocalDescription(await link.pc.createAnswer());
          showAnswer(encodeCode(offer.id, await link.gather()));
          remote = remoteChannel(await link.open());
          return await remote("/api/join", data);
        } catch (error) {
          if (guest === link) close();
          throw error;
        }
      },
      request(path, data) {
        if (room) return room.handle(room.host, path, data);
        if (remote) return remote(path, data);
        throw new Error(disconnected);
      },
      close
    };
  }
  return { session, createHostRoom, encodeCode, decodeCode };
})();

if (typeof module === "object") module.exports = PeerRoom;
