"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Arena = require("../arena.js");

function centeredSpawns() {
  let draws = 0;
  return () => {
    const draw = draws++;
    // Keep the original sector centers and order for the collision geometry fixtures.
    return draw >= 29 && draw < 42 ? 0.999 : 0.5;
  };
}

function fixture() {
  const game = Arena.create(centeredSpawns());
  game.nextRedZone = Infinity;
  for (const other of game.players.slice(1)) {
    other.bot = false;
    other.delay = 10000;
  }
  Arena.setHuman(game, 1);
  return { game, p: game.players[0] };
}

function move(game, p, vector, distance = 1) {
  p.input = vector;
  for (let i = 0; i < distance * 105 / Arena.tickMs; i++) Arena.advance(game);
}

function owner(game, x, y) {
  return game.mask[Math.floor(y * Arena.detail) * Arena.mapWidth + Math.floor(x * Arena.detail)];
}

test("initial spawn locations vary with randomness and remain safely spread out", () => {
  const first = Arena.create(() => 0.2);
  const second = Arena.create(() => 0.8);
  assert.notDeepEqual(first.players.map(p => p.cell), second.players.map(p => p.cell));
  for (const game of [first, second]) {
    for (const p of game.players) {
      assert.ok(p.x > 1 && p.x < Arena.width - 1 && p.y > 1 && p.y < Arena.height - 1);
      assert.equal(p.score, 9);
      assert.equal(owner(game, p.x, p.y), p.id);
      assert.ok(game.players.every(other => other === p || Math.hypot(p.x - other.x, p.y - other.y) >= 7));
    }
  }
});

test("steering preserves an arbitrary angle and normalizes speed", () => {
  const { game, p } = fixture();
  const start = [p.x, p.y];
  move(game, p, [3, 1], 5);
  const dx = p.x - start[0], dy = p.y - start[1];
  assert.ok(Math.abs(dx / dy - 3) < 1e-9);
  assert.ok(Math.abs(Math.hypot(dx, dy) - 5) < 1e-9);
  assert.deepEqual(Arena.steer([0, 0]), null);
  assert.deepEqual(Arena.steer([Infinity, 1]), null);
});

test("direction changes take effect on the next movement tick without changing speed", () => {
  const { game, p } = fixture();
  const startX = p.x, startY = p.y;
  p.input = "east";
  Arena.advance(game);
  assert.equal(p.x, startX + 1 / 3);
  assert.equal(p.y, startY);
  p.input = "south";
  Arena.advance(game);
  assert.equal(p.x, startX + 1 / 3);
  assert.equal(p.y, startY + 1 / 3);
  p.input = null;
  Arena.advance(game);
  assert.equal(p.y, startY + 1 / 3);
});

test("size grows gradually with survival and area, independently of boost", () => {
  const { game, p } = fixture();
  assert.equal(Arena.characterScale(p), 1);
  Arena.advance(game);
  assert.ok(Arena.characterScale(p) > 1 && Arena.characterScale(p) < 1.001);
  p.aliveTicks = Math.round(20000 / Arena.tickMs);
  const timeOnly = Arena.characterScale(p);
  p.score = 180;
  const timeAndArea = Arena.characterScale(p);
  assert.ok(timeAndArea > timeOnly);
  p.boostSpent = 18;
  assert.equal(Arena.characterScale(p), timeAndArea);
  p.score = 9;
  assert.equal(Arena.characterScale(p), timeOnly);
});

test("an oblique loop captures its interior along the drawn edge inside a formerly single cell", () => {
  const { game, p } = fixture();
  move(game, p, [3, 1], 6);
  move(game, p, [-1, 2], 4);
  assert.equal(owner(game, 15, 13.5), 0);
  assert.ok(p.trail.length > 0);
  move(game, p, [-2, -3], 6);
  assert.equal(p.lastDeath, null);
  assert.equal(p.trail.length, 0);
  assert.equal(owner(game, 15.8, 12.1), 1);
  assert.equal(owner(game, 15.8, 11.15), 0);
  assert.equal(owner(game, 15.8, 11.92), 1);
  assert.equal(owner(game, 18.8, 15.5), 0);
  assert.equal(game.covered, game.mask.filter(Boolean).length);
  assert.equal(p.score, game.mask.filter(id => id === p.id).length / Arena.detail ** 2);
});

test("a segment cuts an opponent's line between positions", () => {
  const { game, p } = fixture();
  const other = game.players[1];
  other.delay = 0;
  other.trail = [[12.9, 10], [12.9, 11]];
  move(game, p, [3, 1]);
  assert.equal(other.lastDeath, "cut");
  assert.equal(other.trail.length, 0);
  assert.equal(other.score, 0);
  assert.equal(game.mask.includes(other.id), false);
});

test("a cut before a body collision defeats only the trail owner", () => {
  const { game, p } = fixture();
  const other = game.players[1];
  other.delay = 0;
  other.x = p.x + 0.59;
  other.y = p.y;
  other.trail = [[p.x + 0.27, p.y - 1], [p.x + 0.27, p.y + 1]];
  p.input = "east";
  Arena.advance(game);
  assert.equal(p.lastDeath, null);
  assert.equal(other.lastDeath, "cut");
});

test("a body collision before or at the same instant as a cut defeats both players", () => {
  for (const trailOffset of [0.75, 0.4]) {
    const { game, p } = fixture();
    const other = game.players[1];
    other.delay = 0;
    other.x = p.x + 0.60;
    other.y = p.y;
    other.trail = [[p.x + trailOffset, p.y - 1], [p.x + trailOffset, p.y + 1]];
    p.input = "east";
    Arena.advance(game);
    assert.equal(p.lastDeath, "crash");
    assert.equal(other.lastDeath, "crash");
  }
});

test("two moving characters collide at the same time regardless of player ID", () => {
  for (const reversed of [false, true]) {
    const { game } = fixture();
    const [left, right] = game.players;
    const [a, b] = reversed ? [right, left] : [left, right];
    a.x = 20;
    b.x = 20.8;
    a.y = b.y = 20;
    a.delay = b.delay = 0;
    a.input = "east";
    b.input = "west";
    Arena.advance(game);
    assert.equal(a.lastDeath, "crash");
    assert.equal(b.lastDeath, "crash");
    assert.notEqual(a.deathEffect.id, b.deathEffect.id);
    assert.equal(a.deathEffect.tick, game.tick);
    assert.ok(a.deathEffect.x > 20 && b.deathEffect.x < 20.8);
    assert.equal(a.deathEffect.y, 20);
    assert.deepEqual(Arena.snapshot(game).players[a.id - 1].deathEffect, a.deathEffect);
  }
});

test("an opponent can cut the line only before its owner closes it", () => {
  for (const [attackerY, outcome] of [[8.79, "cut"], [8.60, null]]) {
    const { game, p } = fixture();
    const attacker = game.players[1];
    p.x = 14.05;
    p.y = 10.5;
    p.trail = [[15, 9], [15, 10.5], [p.x, p.y]];
    p.input = "west";
    attacker.x = 15;
    attacker.y = attackerY;
    attacker.delay = 0;
    attacker.input = "south";
    Arena.advance(game);
    assert.equal(p.lastDeath, outcome);
    assert.equal(p.trail.length, 0);
  }
});

test("turning back over an open trail causes a respawn", () => {
  const { game, p } = fixture();
  const origin = p.cell;
  move(game, p, [3, 1], 4);
  move(game, p, [-3, -1]);
  assert.equal(p.lastDeath, "own-trail");
  assert.equal(p.trail.length, 0);
  assert.equal(p.score, 0);
  assert.equal(Arena.characterScale(p), 1);
  assert.equal(game.owners[origin], 0);
  assert.equal(game.players[1].score, 9);
  assert.equal(game.covered, game.mask.filter(Boolean).length);

  p.input = null;
  while (p.delay) Arena.advance(game);
  assert.equal(p.score, 1);
  assert.equal(game.owners[p.cell], p.id);
  assert.equal(game.players[1].score, 9);
});

test("respawns sample a new empty cell and avoid live trails", () => {
  const destinations = [];
  for (const random of [0, 0.9]) {
    const { game, p } = fixture();
    move(game, p, [3, 1], 4);
    move(game, p, [-3, -1]);
    const deathCell = p.cell;
    const other = game.players[1];
    other.delay = 0;
    other.trail = [[0.5, 0.1], [0.5, 0.9]];
    game.random = () => random;
    p.input = null;
    for (let i = 0, delay = p.delay; i < delay; i++) Arena.advance(game);
    assert.equal(p.delay, 0);
    assert.notEqual(p.cell, deathCell);
    assert.notEqual(p.cell, 0);
    assert.equal(owner(game, p.x, p.y), p.id);
    destinations.push(p.cell);
  }
  assert.notEqual(destinations[0], destinations[1]);
});

test("a steady pointer direction slides along a wall without crossing it", () => {
  const { game, p } = fixture();
  p.x = 0.2;
  p.y = 10.3;
  move(game, p, [-4, 1], 5);
  assert.ok(p.x > 0 && p.x < 0.01);
  assert.ok(p.y > 11.4);
});

test("LAN snapshots encode the same territory and preserve fractional positions", () => {
  const { game, p } = fixture();
  move(game, p, [3, 1], 4);
  const snapshot = JSON.parse(JSON.stringify(Arena.snapshot(game)));
  assert.equal(snapshot.players[0].x, p.x);
  assert.deepEqual(snapshot.players[0].trail, p.trail);
  const decoded = new Uint8Array(game.mask.length);
  let offset = 0;
  for (const run of snapshot.maskRuns) {
    const count = run >> 4;
    decoded.fill(run & 15, offset, offset + count);
    offset += count;
  }
  assert.equal(offset, decoded.length);
  assert.deepEqual(decoded, game.mask);
  assert.equal(Arena.snapshot(game, snapshot.ownershipVersion).maskRuns, undefined);
  assert.equal("foods" in snapshot, false);
});

test("bots can progress to the finale and finish with the new collision rules", () => {
  const game = Arena.create(centeredSpawns());
  const limit = (2400 * 105 + Arena.finaleLimitMs) / Arena.tickMs;
  for (let i = 0; i <= limit && game.winner === null; i++) Arena.advance(game);
  assert.ok(game.finale);
  assert.notEqual(game.winner, null);
});
