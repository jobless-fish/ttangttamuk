"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const Arena = require("../arena.js");
const PeerRoom = require("../peer-room.js");

class MemoryChannel extends EventTarget {
  readyState = "connecting";
  bufferedAmount = 0;

  send(data) {
    if (this.readyState !== "open") throw new Error("Channel is closed");
    setImmediate(() => {
      if (this.other.readyState === "open") this.other.dispatchEvent(new MessageEvent("message", { data }));
    });
  }

  close() {
    for (const channel of [this, this.other].filter(Boolean)) {
      if (channel.readyState === "closed") continue;
      channel.readyState = "closed";
      channel.dispatchEvent(new Event("close"));
    }
  }
}

test("manual WebRTC offer and answer connect a guest to the host game", async () => {
  const known = new Map();
  let index = 0;
  class MemoryPeer extends EventTarget {
    id = ++index;
    iceGatheringState = "new";
    connectionState = "new";

    constructor() {
      super();
      known.set(this.id, this);
    }

    createDataChannel() { return (this.channel = new MemoryChannel()); }
    description(type) { return { type, sdp: `v=0\r\nm=application mock\r\na=peer:${this.id}\r\n` }; }
    async createOffer() { return this.description("offer"); }
    async createAnswer() { return this.description("answer"); }
    async setLocalDescription(description) {
      this.localDescription = description;
      this.iceGatheringState = "complete";
      this.dispatchEvent(new Event("icegatheringstatechange"));
    }

    async setRemoteDescription(description) {
      if (description.type !== "answer") return;
      const other = known.get(Number(description.sdp.match(/a=peer:(\d+)/)[1]));
      const guestChannel = new MemoryChannel();
      other.channel = guestChannel;
      this.channel.other = guestChannel;
      guestChannel.other = this.channel;
      setImmediate(() => {
        const event = new Event("datachannel");
        event.channel = guestChannel;
        other.dispatchEvent(event);
        for (const channel of [this.channel, guestChannel]) {
          channel.readyState = "open";
          channel.dispatchEvent(new Event("open"));
        }
      });
    }

    close() { this.channel?.close(); }
  }
  const previous = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = MemoryPeer;
  const host = PeerRoom.session();
  const guest = PeerRoom.session();
  try {
    const owner = host.create({ name: "방장" });
    const offer = await host.invite();
    assert.match(offer, /^[A-Za-z0-9_-]+$/);
    let answerReady;
    const answer = new Promise(resolve => { answerReady = resolve; });
    const joining = guest.join(offer, { name: "친구", tint: "#884466" }, answerReady);
    await host.accept(await answer);
    const friend = await joining;
    assert.equal(friend.room, owner.room);
    assert.equal(friend.id, 2);
    assert.equal((await guest.request("/api/state", {})).started, false);
    await assert.rejects(guest.request("/api/start", { token: owner.token }), /방장만/);
    const start = await host.request("/api/start", {});
    const seen = await guest.request("/api/state", { direction: "east" });
    assert.equal(seen.started, true);
    assert.equal(seen.round, start.round);
    assert.deepEqual(seen.game.maskRuns, start.game.maskRuns);
    assert.equal(seen.game.players[1].name, "친구");
    assert.equal(seen.game.players[1].tint, "#884466");
    assert.equal((await guest.request("/api/state", {
      round: seen.round, maskVersion: seen.game.ownershipVersion
    })).game.maskRuns, undefined);
    guest.close();
    assert.equal((await host.request("/api/state", {})).game.players[1].bot, true);
  } finally {
    guest.close();
    host.close();
    globalThis.RTCPeerConnection = previous;
  }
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
