"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const Arena = require("../arena.js");
const PeerRoom = require("../peer-room.js");

class MemoryChannel extends EventEmitter {
  open = false;
  closed = false;

  constructor(label) {
    super();
    this.label = label;
  }

  send(data) {
    if (!this.open) throw new Error("Channel is closed");
    setImmediate(() => {
      if (this.other.open) this.other.emit("data", data);
    });
  }

  close() {
    for (const channel of [this, this.other]) {
      if (channel.closed) continue;
      channel.closed = true;
      channel.open = false;
      channel.emit("close");
    }
  }
}

test("the same invite automatically connects friends to the host game", async () => {
  const known = new Map();
  class MemoryPeer extends EventEmitter {
    connections = [];

    constructor(id) {
      super();
      this.id = id;
      known.set(id, this);
      queueMicrotask(() => { this.open = true; this.emit("open"); });
    }

    connect(id, { label }) {
      const local = new MemoryChannel(label);
      const incoming = new MemoryChannel(label);
      local.other = incoming;
      incoming.other = local;
      this.connections.push(local);
      setImmediate(() => {
        const host = known.get(id);
        if (!host) { this.emit("error", { type: "peer-unavailable" }); return; }
        host.connections.push(incoming);
        host.emit("connection", incoming);
        for (const channel of [local, incoming]) {
          if (channel.closed) continue;
          channel.open = true;
          channel.emit("open");
        }
      });
      return local;
    }

    disconnect() { known.delete(this.id); }
    destroy() {
      this.disconnect();
      for (const channel of this.connections) channel.close();
    }
  }
  const host = PeerRoom.session(MemoryPeer);
  const guest = PeerRoom.session(MemoryPeer);
  const other = PeerRoom.session(MemoryPeer);
  const late = PeerRoom.session(MemoryPeer);
  try {
    const owner = await host.create({ name: "방장" });
    const friends = await Promise.all([
      guest.join(owner.inviteId, { name: "친구", tint: "#884466" }),
      other.join(owner.inviteId, {})
    ]);
    assert.deepEqual(friends.map(friend => friend.room), [owner.room, owner.room]);
    assert.deepEqual(friends.map(friend => friend.id), [2, 3]);
    const waiting = await guest.request("/api/state", {});
    assert.equal(waiting.started, false);
    assert.equal(waiting.game.players[2].name, "플레이어 3");
    assert.equal(waiting.game.players.filter(player => player.active && player.bot).length, 0);
    await assert.rejects(guest.request("/api/bot", { add: true }), /방장만/);
    await host.request("/api/bot", { add: true });
    assert.equal((await guest.request("/api/state", {})).game.players[3].active, true);
    await host.request("/api/bot", { add: false });
    assert.equal((await guest.request("/api/state", {})).game.players[3].active, false);
    await host.request("/api/bot", { add: true });
    await guest.request("/api/profile", { id: owner.id, name: "  새 이름  ", tint: "#448866" });
    const profiles = (await other.request("/api/state", {})).game.players;
    assert.equal(profiles[0].name, "방장");
    assert.equal(profiles[1].name, "새 이름");
    assert.equal(profiles[1].color, "#448866");
    await other.request("/api/profile", { name: "기본 색상", tint: "#123456" });
    await other.request("/api/profile", { name: "기본 색상", tint: null });
    const original = (await host.request("/api/state", {})).game.players[2];
    assert.equal(original.tint, null);
    assert.equal(original.color, Arena.palette[2]);
    await assert.rejects(guest.request("/api/start", { token: owner.token }), /방장만/);
    const start = await host.request("/api/start", {});
    const seen = await guest.request("/api/state", { direction: "east" });
    assert.equal(seen.started, true);
    assert.equal(seen.round, start.round);
    assert.deepEqual(seen.game.maskRuns, start.game.maskRuns);
    assert.equal(seen.game.players[1].name, "새 이름");
    assert.equal(seen.game.players[1].tint, "#448866");
    assert.equal((await guest.request("/api/state", {
      round: seen.round, maskVersion: seen.game.ownershipVersion
    })).game.maskRuns, undefined);
    assert.equal(seen.game.players.filter(player => player.active && player.bot).length, 1);
    const newPlayer = await late.join(owner.inviteId, { name: "늦은 친구" });
    assert.equal(newPlayer.id, 5);
    await late.request("/api/profile", { name: "경기 중 변경" });
    const ongoing = await late.request("/api/state", {});
    assert.equal(ongoing.game.players[4].name, "경기 중 변경");
    assert.equal(ongoing.game.players[4].active, true);
    assert.ok(ongoing.game.players[4].score > 0);
    assert.equal(ongoing.round, start.round);
    guest.close();
    const vacant = (await host.request("/api/state", {})).game.players[1];
    assert.equal(vacant.active, false);
    assert.equal(vacant.score, 0);
    host.close();
    await assert.rejects(late.request("/api/state", {}), /방이 없습니다/);
    await assert.rejects(late.join(owner.inviteId, {}), /방이 없습니다/);
  } finally {
    for (const session of [late, other, guest, host]) session.close();
  }
});

test("the three minute wall-clock limit closes the game without revealing uncaptured land", () => {
  let time = 1000;
  const room = PeerRoom.createHostRoom(() => time);
  room.handle(room.host, "/api/join", { name: "방장" });
  room.handle(room.host, "/api/bot", { add: true });
  const start = room.handle(room.host, "/api/start");
  time += Arena.matchLimitMs - 1;
  room.tick();
  const almost = room.handle(room.host, "/api/state");
  assert.equal(almost.game.winner, null);
  time++;
  room.tick();
  const result = room.handle(room.host, "/api/state", { round: start.round, maskVersion: almost.game.ownershipVersion });
  assert.equal(result.game.finishReason, "timeout");
  assert.equal(result.game.elapsedMs, 180000);
  assert.equal(result.game.tick, almost.game.tick);
  assert.equal(result.game.revealed, almost.game.revealed);
  assert.equal(result.game.maskRuns, undefined);
  assert.ok(result.game.revealed < Arena.size);
  assert.equal(Arena.rankPlayers(result.game.players, result.game.winner).length, 2);
  assert.throws(() => room.handle({}, "/api/join"), /경기가 끝났습니다/);
  assert.equal(room.handle(room.host, "/api/start").game.elapsedMs, 0);
});

test("host room handles fourteen participants and only the host can start", () => {
  let time = 0;
  const room = PeerRoom.createHostRoom(() => time);
  const host = room.handle(room.host, "/api/join", { name: "방장" });
  const keys = Array.from({ length: 13 }, () => ({}));
  for (const key of keys) room.handle(key, "/api/join");
  assert.throws(() => room.handle({}, "/api/join"), /가득/);
  assert.throws(() => room.handle(keys[0], "/api/start", { token: host.token }), /방장만/);
  assert.equal(room.handle(room.host, "/api/start").game.players.filter(p => !p.bot).length, 14);
  time = 20001;
  room.tick();
  assert.equal(room.handle(room.host, "/api/state").game.players.filter(p => !p.bot).length, 1);
  assert.equal(room.handle(room.host, "/api/state").game.tick, 1);
  assert.ok(Arena.tickMs > 0);
});
