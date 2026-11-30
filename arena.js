(function () {
  "use strict";

  const width = 80;
  const height = 60;
  const size = width * height;
  const detail = 12;
  const mapWidth = width * detail;
  const mapHeight = height * detail;
  const areaUnit = detail * detail;
  const trailRadius = 0.16;
  const bodyRadius = 0.18;
  const bodyContactRadius = bodyRadius * 2;
  const contactEpsilon = 1e-8;
  const finaleArea = size * 0.99;
  const tickMs = 35;
  const matchLimitMs = 180_000;
  const humanStep = tickMs / 105;
  const botStepTicks = 210 / tickMs;
  const boostCost = 0.5;
  const defenseMs = 20_000;
  const finaleLimitMs = 55_000;
  const defenseBreakSize = 6;
  const redWarningMs = 3400;
  const redImpactMs = 750;
  const palette = [
    "#95B294", "#C37478", "#7696B5", "#C9A464", "#9F8BB7", "#BA855F", "#709EA2",
    "#B6819F", "#9CA56E", "#C6BC7C", "#8A96AD", "#CA9C8C", "#608F83", "#B5B1A6"
  ];
  const directions = {
    north: [0, -1], "north-east": [1, -1], east: [1, 0], "south-east": [1, 1],
    south: [0, 1], "south-west": [-1, 1], west: [-1, 0], "north-west": [-1, -1]
  };
  const cardinalSteps = ["north", "east", "south", "west"];
  const steps = Object.keys(directions);

  function combineDirections(values) {
    const active = new Set(values);
    const x = Number(active.has("east")) - Number(active.has("west"));
    const y = Number(active.has("south")) - Number(active.has("north"));
    return steps.find(name => directions[name][0] === x && directions[name][1] === y) || null;
  }
  const spawnAnchors = [
    [12, 10], [30, 10], [48, 10], [67, 10], [8, 28], [23, 28], [38, 28],
    [55, 28], [70, 28], [8, 48], [23, 48], [38, 48], [55, 48], [70, 48]
  ];
  const neighbors = Array.from({ length: size }, (_, cell) => {
    const x = cell % width;
    const y = Math.floor(cell / width);
    return [y > 0 ? cell - width : -1, x < width - 1 ? cell + 1 : -1,
      y < height - 1 ? cell + width : -1, x > 0 ? cell - 1 : -1];
  });

  function initialSpawns(random) {
    // Jitter one spawn in each part of the map, then shuffle who gets each part.
    const points = spawnAnchors.map(([x, y]) => [
      x + Math.floor(random() * 9) - 4,
      y + Math.floor(random() * 11) - 5
    ]);
    for (let i = points.length - 1; i > 0; i--) {
      const choice = Math.floor(random() * (i + 1));
      [points[i], points[choice]] = [points[choice], points[i]];
    }
    return points;
  }

  function isColor(value) {
    return typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
  }

  function survivalSeconds(player) {
    return player.aliveTicks * tickMs / 1000;
  }

  function boostSeconds(player) {
    return Math.max(0, survivalSeconds(player) - player.boostSpent);
  }

  function characterScale(player) {
    if (player.delay) return 1;
    const seconds = survivalSeconds(player);
    const area = Math.max(0, player.score - 9);
    return 1 + 0.4 * seconds / (seconds + 22) + 0.42 * area / (area + 120);
  }

  function claimBonusRadius(player) {
    const seconds = boostSeconds(player);
    if (seconds >= 24) return 2;
    if (seconds >= 10) return 1;
    return 0;
  }

  function claimPixel(game, x, y, id) {
    const index = y * mapWidth + x;
    const previous = game.mask[index];
    if (previous === id) return;
    if (previous) game.players[previous - 1].area--;
    else game.covered++;
    if (id) {
      const player = game.players[id - 1];
      player.area++;
      const bounds = player.bounds;
      bounds[0] = Math.min(bounds[0], x);
      bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x);
      bounds[3] = Math.max(bounds[3], y);
    } else game.covered--;
    game.mask[index] = id;
    if (x % detail === detail / 2 && y % detail === detail / 2) {
      game.owners[Math.floor(y / detail) * width + Math.floor(x / detail)] = id;
    }
    game.ownershipVersion++;
  }

  function claimCell(game, cell, id) {
    const x0 = cell % width * detail;
    const y0 = Math.floor(cell / width) * detail;
    for (let y = y0; y < y0 + detail; y++) {
      for (let x = x0; x < x0 + detail; x++) claimPixel(game, x, y, id);
    }
  }

  function updateArea(game) {
    game.revealed = game.covered / areaUnit;
    for (const player of game.players) player.score = player.area / areaUnit;
  }

  function ownerAt(game, x, y) {
    return game.mask[Math.floor(y * detail) * mapWidth + Math.floor(x * detail)];
  }

  function steer(value) {
    if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) return null;
    const [x, y] = value;
    const length = Math.hypot(x, y);
    return length > 0 && Number.isFinite(length) ? [x / length, y / length] : null;
  }

  function create(random = Math.random, roster) {
    const game = {
      owners: new Uint8Array(size), mask: new Uint8Array(mapWidth * mapHeight), covered: 0,
      players: [], revealed: 0, ownershipVersion: 0, tick: 0, elapsedMs: 0, winner: null, finishReason: null, finale: null,
      nextDeathId: 0,
      random, redZone: null, nextRedZone: 15_000 + random() * 7000
    };
    game.players = initialSpawns(random).map(([x, y], index) => ({
      id: index + 1, cell: y * width + x,
      active: !roster || roster.includes(index + 1),
      direction: "south", input: null, color: palette[index], tint: palette[index],
      x: x + 0.5, y: y + 0.5, bot: true, score: 0, area: 0,
      bounds: [mapWidth, mapHeight, -1, -1], trail: [], moving: false, delay: 0, aliveTicks: 0, lastDeath: null, deathEffect: null,
      inputBoost: false, boosting: false,
      boostSpent: 0, boostLocked: false
    }));
    for (const player of game.players) {
      if (player.active) claimStartingLand(game, player);
    }
    updateArea(game);
    return game;
  }

  function claimStartingLand(game, player) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) claimCell(game, player.cell + dy * width + dx, player.id);
    }
  }

  function setSlot(game, id, active, late = false) {
    const player = game.players[id - 1];
    if (player.active === active) return;
    respawn(game, player, null);
    player.deathEffect = null;
    player.active = active;
    player.bot = true;
    player.name = "";
    player.input = null;
    player.inputBoost = false;
    player.color = player.tint = palette[id - 1];
    player.spawnOnOwned = late;
    if (active && late) {
      player.delay = placeRespawn(game, player) ? 0 : 1;
    } else if (active) {
      claimStartingLand(game, player);
      player.delay = 0;
      player.respawning = false;
    }
    updateArea(game);
  }

  function changeBot(game, bots, add) {
    const id = add ? game.players.find(player => !player.active)?.id : [...bots].at(-1);
    if (!id) throw new Error(add ? "빈자리가 없습니다." : "뺄 봇이 없습니다.");
    if (add) bots.add(id);
    else bots.delete(id);
    setSlot(game, id, add);
  }

  function respawn(game, player, reason, x = player.x, y = player.y) {
    if (reason) {
      player.deathEffect = {
        id: ++game.nextDeathId, tick: game.tick, x, y, direction: player.direction,
        tint: player.tint, scale: characterScale(player)
      };
    }
    player.trail.length = 0;
    const [left, top, right, bottom] = player.bounds;
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        if (game.mask[y * mapWidth + x] === player.id) claimPixel(game, x, y, 0);
      }
    }
    player.bounds = [mapWidth, mapHeight, -1, -1];
    player.respawning = true;
    player.moving = false;
    player.delay = player.bot ? 8 : 840 / tickMs;
    player.aliveTicks = 0;
    player.lastDeath = reason;
    player.boosting = false;
    player.boostSpent = 0;
    player.boostLocked = false;
  }

  function placeRespawn(game, player) {
    const threats = game.players.filter(other => other.active && other !== player && !other.delay);
    const warning = game.redZone?.phase === "warning" ? game.redZone : null;
    const isSafe = cell => {
      const x = cell % width + 0.5;
      const y = Math.floor(cell / width) + 0.5;
      if (warning && Math.hypot(x - (warning.cell % width + 0.5),
          y - (Math.floor(warning.cell / width) + 0.5)) <= warning.radius + 1) return false;
      for (const other of threats) {
        if (Math.hypot(other.x - x, other.y - y) < 1.25) return false;
        for (let i = 1; i < other.trail.length; i++) {
          if (distanceToSegment(x, y, other.trail[i - 1], other.trail[i]) < 0.75) return false;
        }
      }
      return true;
    };
    const candidates = [];
    for (let candidate = 0; candidate < size; candidate++) {
      if (!game.owners[candidate] && candidate !== player.cell) candidates.push(candidate);
    }
    let cell = -1;
    while (candidates.length) {
      const index = Math.floor(game.random() * candidates.length);
      const choice = candidates[index];
      candidates[index] = candidates[candidates.length - 1];
      candidates.pop();
      if (isSafe(choice)) {
        cell = choice;
        break;
      }
    }
    if (cell < 0 && !game.owners[player.cell] && isSafe(player.cell)) cell = player.cell;
    if (cell < 0 && player.spawnOnOwned) {
      const offset = Math.floor(game.random() * size);
      for (let step = 0; step < size; step++) {
        const choice = (offset + step) % size;
        if (isSafe(choice)) { cell = choice; break; }
      }
      if (cell >= 0) claimCell(game, cell, player.id);
    }
    if (cell < 0) return false;
    const x0 = cell % width * detail;
    const y0 = Math.floor(cell / width) * detail;
    for (let y = y0; y < y0 + detail; y++) {
      for (let x = x0; x < x0 + detail; x++) {
        if (!game.mask[y * mapWidth + x]) claimPixel(game, x, y, player.id);
      }
    }
    player.cell = cell;
    player.x = cell % width + 0.5;
    player.y = Math.floor(cell / width) + 0.5;
    player.respawning = false;
    player.spawnOnOwned = false;
    return true;
  }

  function distanceToSegment(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / lengthSquared)) : 0;
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
  }

  function paintSegment(a, b, radius, paint) {
    const left = Math.max(0, Math.floor((Math.min(a[0], b[0]) - radius) * detail));
    const right = Math.min(mapWidth - 1, Math.floor((Math.max(a[0], b[0]) + radius) * detail));
    const top = Math.max(0, Math.floor((Math.min(a[1], b[1]) - radius) * detail));
    const bottom = Math.min(mapHeight - 1, Math.floor((Math.max(a[1], b[1]) + radius) * detail));
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        if (distanceToSegment((x + 0.5) / detail, (y + 0.5) / detail, a, b) <= radius) paint(x, y);
      }
    }
  }

  function closeTrail(game, player, end) {
    const path = [...player.trail, end];
    const [minX, minY, maxX, maxY] = player.bounds;
    let left = minX, top = minY, right = maxX, bottom = maxY;
    for (const [x, y] of path) {
      left = Math.min(left, Math.floor(x * detail));
      top = Math.min(top, Math.floor(y * detail));
      right = Math.max(right, Math.floor(x * detail));
      bottom = Math.max(bottom, Math.floor(y * detail));
    }
    const padding = Math.ceil(trailRadius * detail) + 2;
    left = Math.max(0, left - padding);
    top = Math.max(0, top - padding);
    right = Math.min(mapWidth - 1, right + padding);
    bottom = Math.min(mapHeight - 1, bottom + padding);
    const stride = right - left + 1;
    const count = stride * (bottom - top + 1);
    const queue = new Int32Array(count);
    const global = i => (top + Math.floor(i / stride)) * mapWidth + left + i % stride;

    function regions() {
      const labels = new Int32Array(count);
      const groups = [];
      for (let i = 0; i < count; i++) {
        if (labels[i]) continue;
        if (game.mask[global(i)] === player.id) {
          labels[i] = -1;
          continue;
        }
        const label = groups.length + 1;
        let tail = 0;
        let touchesExterior = false;
        const add = next => {
          if (labels[next]) return;
          if (game.mask[global(next)] === player.id) labels[next] = -1;
          else {
            labels[next] = label;
            queue[tail++] = next;
          }
        };
        add(i);
        for (let head = 0; head < tail; head++) {
          const point = queue[head], column = point % stride;
          if (column > 0) add(point - 1);
          else if (left > 0) touchesExterior = true;
          if (column < stride - 1) add(point + 1);
          else if (right < mapWidth - 1) touchesExterior = true;
          if (point >= stride) add(point - stride);
          else if (top > 0) touchesExterior = true;
          if (point + stride < count) add(point + stride);
          else if (bottom < mapHeight - 1) touchesExterior = true;
        }
        groups.push({ first: i, length: tail, touchesExterior });
      }
      return { labels, groups };
    }

    const before = regions().labels;
    for (let i = 1; i < path.length; i++) {
      paintSegment(path[i - 1], path[i], trailRadius, (x, y) => claimPixel(game, x, y, player.id));
    }
    const after = regions();
    const outside = new Map();
    for (const group of after.groups) {
      const prior = before[group.first];
      const current = outside.get(prior);
      if (!current || (group.touchesExterior && !current.touchesExterior) ||
          (group.touchesExterior === current.touchesExterior && group.length > current.length)) {
        outside.set(prior, group);
      }
    }
    for (let i = 0; i < count; i++) {
      const group = after.groups[after.labels[i] - 1];
      if (group && !group.touchesExterior && group !== outside.get(before[i])) {
        claimPixel(game, left + i % stride, top + Math.floor(i / stride), player.id);
      }
    }
    // Keep the growth bonus on the actual route, and only over neutral land.
    const bonus = claimBonusRadius(player);
    if (bonus) for (let i = 1; i < path.length; i++) {
      paintSegment(path[i - 1], path[i], bonus, (x, y) => {
        if (!game.mask[y * mapWidth + x]) claimPixel(game, x, y, player.id);
      });
    }
    player.trail.length = 0;
  }

  function findStep(game, player, target, blocked) {
    const queue = new Int16Array(size);
    const firstStep = new Int8Array(size).fill(-1);
    let length = 1;
    queue[0] = player.cell;
    firstStep[player.cell] = 4;
    for (let index = 0; index < length; index++) {
      const cell = queue[index];
      for (let offset = 0; offset < cardinalSteps.length; offset++) {
        const step = (offset + player.id) % cardinalSteps.length;
        const next = neighbors[cell][step];
        if (next < 0 || firstStep[next] !== -1 || blocked.has(next)) continue;
        firstStep[next] = index === 0 ? step : firstStep[cell];
        const owner = game.owners[next];
        if (owner === target || (target === null && owner !== player.id)) return cardinalSteps[firstStep[next]];
        queue[length++] = next;
      }
    }
    return null;
  }

  function botStep(game, player, reserved) {
    const leader = game.revealed >= finaleArea ? game.finale?.leader : null;
    const target = leader ? (leader === player.id ? null : leader) : 0;
    // Avoid throwing away a bot's entire territory on a routine expansion route.
    const blocked = new Set(reserved);
    for (const [x, y] of player.trail) {
      const col = Math.floor(x), row = Math.floor(y);
      if (Math.abs(x - col - 0.5) < 0.23 && Math.abs(y - row - 0.5) < 0.23) blocked.add(row * width + col);
    }
    for (const other of game.players) {
      if (!other.active || other === player || other.delay) continue;
      blocked.add(other.cell);
      if (!leader && other.bot) {
        for (const [x, y] of other.trail) blocked.add(Math.floor(y) * width + Math.floor(x));
      }
    }
    if (player.trail.length === 0) {
      return findStep(game, player, target, blocked) || (leader ? findStep(game, player, null, blocked) : null);
    }
    const goHome = findStep(game, player, player.id, blocked);
    const keepGoing = findStep(game, player, target, blocked);
    // Stagger the lengths of excursions to give the bots different routes.
    if ((player.trail.length >= 3 + player.id % 6 || !keepGoing) && goHome) return goHome;
    if (player.trail.length < 18 && keepGoing) return keepGoing;
    return goHome || keepGoing || cardinalSteps.find((_, index) => {
      const next = neighbors[player.cell][index];
      return next >= 0 && !blocked.has(next);
    });
  }

  function updateFinale(game) {
    const previous = game.finale;
    const canFinish = game.redZone?.phase !== "warning";
    const outOfTime = previous && (game.tick - previous.started) * tickMs >= finaleLimitMs;
    if (outOfTime && canFinish) {
      game.winner = rankPlayers(game.players, previous.leader)[0].id;
      return;
    }
    if (game.revealed < finaleArea) {
      if (previous) previous.defendedSince = null;
      return;
    }
    const leader = rankPlayers(game.players, previous?.leader)[0];
    if (!previous) {
      game.finale = { leader: leader.id, score: leader.score, started: game.tick, defendedSince: game.tick };
      return;
    }
    if (previous.defendedSince === null || leader.id !== previous.leader || previous.score - leader.score >= defenseBreakSize) {
      previous.leader = leader.id;
      previous.defendedSince = game.tick;
    }
    previous.score = leader.score;
    if (canFinish && (game.tick - previous.defendedSince) * tickMs >= defenseMs) {
      game.winner = leader.id;
    }
  }

  function updateRedZone(game) {
    const now = game.tick * tickMs;
    const zone = game.redZone;
    if (zone) {
      if (now < zone.until) return;
      if (zone.phase === "warning") {
        const center = [zone.cell % width + 0.5, Math.floor(zone.cell / width) + 0.5];
        paintSegment(center, center, zone.radius + 0.5, (x, y) => claimPixel(game, x, y, 0));
        updateArea(game);
        if (game.finale && game.revealed < finaleArea) game.finale.defendedSince = null;
        game.redZone = { ...zone, phase: "impact", started: now, until: now + redImpactMs };
        game.nextRedZone = now + 15_000 + game.random() * 9000;
      } else {
        game.redZone = null;
      }
      return;
    }
    if (now < game.nextRedZone || !game.revealed) return;
    if (game.finale && now + redWarningMs >= game.finale.started * tickMs + finaleLimitMs) return;
    let chosen = Math.floor(game.random() * game.covered);
    const pixel = game.mask.findIndex(owner => owner && chosen-- === 0);
    const cell = Math.floor(pixel / mapWidth / detail) * width + Math.floor(pixel % mapWidth / detail);
    const radius = 4 + Math.floor(game.random() * 3);
    game.redZone = { cell, radius, phase: "warning", started: now, until: now + redWarningMs };
  }

  function circleContact(x, y, dx, dy, radius) {
    const c = x * x + y * y - radius * radius;
    if (c <= 0) return 0;
    const speedSquared = dx * dx + dy * dy;
    if (!speedSquared) return Infinity;
    const along = x * dx + y * dy;
    const discriminant = along * along - speedSquared * c;
    if (along >= 0 || discriminant < 0) return Infinity;
    const time = (-along - Math.sqrt(discriminant)) / speedSquared;
    return time <= 1 ? time : Infinity;
  }

  function trailContact(move, a, b) {
    const { from, to, dx, dy } = move;
    for (let axis = 0; axis < 2; axis++) {
      if (Math.max(from[axis], to[axis]) + trailRadius < Math.min(a[axis], b[axis]) ||
          Math.max(a[axis], b[axis]) + trailRadius < Math.min(from[axis], to[axis])) return Infinity;
    }
    const x = from[0] - a[0], y = from[1] - a[1];
    const sx = b[0] - a[0], sy = b[1] - a[1];
    const length = Math.hypot(sx, sy);
    let time = Math.min(circleContact(x, y, dx, dy, trailRadius),
      circleContact(x - sx, y - sy, dx, dy, trailRadius));
    if (!length) return time;
    const ux = sx / length, uy = sy / length;
    // The trail is a rectangle with round caps. Find when the moving center first enters it.
    const ranges = [
      [x * ux + y * uy, dx * ux + dy * uy, 0, length],
      [-x * uy + y * ux, -dx * uy + dy * ux, -trailRadius, trailRadius]
    ];
    let enter = 0, exit = 1;
    for (const [start, velocity, min, max] of ranges) {
      if (Math.abs(velocity) < contactEpsilon) {
        if (start < min || start > max) return time;
        continue;
      }
      const first = (min - start) / velocity, last = (max - start) / velocity;
      enter = Math.max(enter, Math.min(first, last));
      exit = Math.min(exit, Math.max(first, last));
      if (enter > exit) return time;
    }
    return Math.min(time, enter);
  }

  function firstTrailContact(move, owner) {
    const path = owner.trail;
    if (path.length < 2) return Infinity;
    const own = move.player === owner;
    let safeTail = own ? bodyContactRadius + trailRadius : 0;
    let earliest = Infinity;
    for (let i = path.length - 1; i > 0; i--) {
      const a = path[i - 1];
      let b = path[i];
      if (safeTail) {
        const x = b[0] - a[0], y = b[1] - a[1];
        const length = Math.hypot(x, y);
        if (i === path.length - 1 && length &&
            x * move.dx + y * move.dy < 0 &&
            Math.abs(x * move.dy - y * move.dx) < length * move.length * 0.12) return 0;
        if (length <= safeTail) {
          safeTail -= length;
          continue;
        }
        b = [b[0] - x * safeTail / length, b[1] - y * safeTail / length];
        safeTail = 0;
      }
      earliest = Math.min(earliest, trailContact(move, a, b));
      if (earliest === 0) break;
    }
    return earliest;
  }

  function planMove(game, player, vector, boost) {
    const from = [player.x, player.y];
    const to = [
      Math.max(0.001, Math.min(width - 0.001, from[0] + vector[0])),
      Math.max(0.001, Math.min(height - 0.001, from[1] + vector[1]))
    ];
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (length < contactEpsilon) return null;
    const facing = Math.round(Math.atan2(vector[0], -vector[1]) / (Math.PI / 4));
    player.direction = steps[(facing + steps.length) % steps.length];
    const samples = Math.ceil(length * detail * 2);
    let closesAt = Infinity;
    if (player.trail.length) {
      for (let i = 1; i <= samples; i++) {
        const time = i / samples;
        if (ownerAt(game, from[0] + dx * time, from[1] + dy * time) === player.id) {
          closesAt = time;
          break;
        }
      }
    }
    return { player, from, to, dx, dy, length, samples, boost, closesAt };
  }

  function resolveMoves(game, moves, activePlayers) {
    if (!moves.length) return;
    const planned = new Map(moves.map(move => [move.player, move]));
    const events = [];
    const trails = activePlayers.filter(player => player.trail.length > 1).map(owner => {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const [x, y] of owner.trail) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      return { owner, left, right, top, bottom };
    });
    for (const move of moves) {
      const { from, to } = move;
      for (const { owner, left, right, top, bottom } of trails) {
        if (Math.max(from[0], to[0]) + trailRadius < left || Math.min(from[0], to[0]) - trailRadius > right ||
            Math.max(from[1], to[1]) + trailRadius < top || Math.min(from[1], to[1]) - trailRadius > bottom) continue;
        const time = firstTrailContact(move, owner);
        if (Number.isFinite(time) && time <= (planned.get(owner)?.closesAt ?? Infinity)) {
          events.push({ time, actor: move.player, owner, reason: move.player === owner ? "own-trail" : "cut" });
        }
      }
    }
    for (let i = 0; i < activePlayers.length; i++) {
      for (let j = i + 1; j < activePlayers.length; j++) {
        const a = activePlayers[i], b = activePlayers[j];
        const first = planned.get(a), second = planned.get(b);
        if (!first && !second) continue;
        const time = circleContact(a.x - b.x, a.y - b.y, (first?.dx ?? 0) - (second?.dx ?? 0),
          (first?.dy ?? 0) - (second?.dy ?? 0), bodyContactRadius);
        if (Number.isFinite(time)) events.push({ time, actor: a, owner: b, reason: "crash" });
      }
    }
    events.sort((a, b) => a.time - b.time);
    const defeated = new Map();
    for (let start = 0; start < events.length;) {
      let end = start;
      const group = [];
      while (end < events.length && events[end].time - events[start].time <= contactEpsilon) {
        const event = events[end++];
        if (!defeated.has(event.actor) && !defeated.has(event.owner)) group.push(event);
      }
      const instant = new Map();
      for (const { actor, owner, reason } of group) {
        if (reason === "crash") {
          instant.set(actor, reason);
          instant.set(owner, reason);
        }
      }
      for (const { actor, reason } of group) {
        if (reason === "own-trail" && !instant.has(actor)) instant.set(actor, reason);
      }
      for (const { actor, owner, reason } of group) {
        const earlierReason = instant.get(actor);
        if (reason === "cut" && (!earlierReason || earlierReason === "cut") && !instant.has(owner)) {
          instant.set(owner, reason);
        }
      }
      for (const [player, reason] of instant) defeated.set(player, { reason, time: events[start].time });
      start = end;
    }
    for (const [player, { reason, time }] of defeated) {
      const move = planned.get(player);
      respawn(game, player, reason, player.x + (move?.dx ?? 0) * time, player.y + (move?.dy ?? 0) * time);
    }
    for (const move of moves) {
      if (!defeated.has(move.player)) applyMove(game, move);
    }
  }

  function applyMove(game, { player, from, to, length, samples, boost }) {
    if (boost) {
      player.boosting = true;
      player.boostSpent += boostCost * length;
    }
    let previous = from;
    for (let i = 1; i <= samples; i++) {
      const point = [from[0] + (to[0] - from[0]) * i / samples, from[1] + (to[1] - from[1]) * i / samples];
      if (ownerAt(game, ...point) === player.id) {
        if (player.trail.length) closeTrail(game, player, point);
      } else if (!player.trail.length) {
        player.trail.push(previous);
      }
      previous = point;
    }
    if (player.trail.length) player.trail.push(to);
    [player.x, player.y] = to;
    player.cell = Math.floor(player.y) * width + Math.floor(player.x);
    player.moving = true;
  }

  function rankPlayers(players, preferredId) {
    return players.filter(player => player.active).sort((a, b) => b.score - a.score ||
      Number(b.id === preferredId) - Number(a.id === preferredId) || a.id - b.id);
  }

  function advance(game, elapsedMs = (game.tick + 1) * tickMs) {
    if (game.winner !== null) return;
    game.elapsedMs = Math.max(game.elapsedMs, Math.min(matchLimitMs, elapsedMs));
    if (game.elapsedMs === matchLimitMs) {
      game.finishReason = "timeout";
      game.winner = rankPlayers(game.players, game.finale?.leader)[0].id;
      return;
    }
    game.tick++;
    updateRedZone(game);
    const players = game.players.filter(player => player.active);
    for (const player of players) {
      if (!player.delay) player.aliveTicks++;
    }
    const moves = [];
    const followUps = [];
    const reservedBotCells = new Set();
    const activePlayers = players.filter(player => !player.delay);
    for (const player of players) {
      if (player.bot && (game.tick + (player.id % 2) * (botStepTicks / 2)) % botStepTicks) continue;
      player.moving = false;
      player.boosting = false;
      if (!player.inputBoost) player.boostLocked = false;
      if (player.delay) {
        player.delay--;
        if (!player.delay && player.respawning && !placeRespawn(game, player)) player.delay = 1;
        continue;
      }
      const input = player.bot ? botStep(game, player, reservedBotCells) : player.input;
      const vector = steer(steps.includes(input) ? directions[input] : input);
      if (!vector) continue;
      if (!player.bot && player.inputBoost && boostSeconds(player) < boostCost * 2) player.boostLocked = true;
      const boost = !player.bot && player.inputBoost && !player.boostLocked;
      const step = player.bot ? vector : vector.map(component => component * humanStep);
      const move = planMove(game, player, step, boost);
      if (!move) continue;
      if (player.bot) reservedBotCells.add(Math.floor(move.to[1]) * width + Math.floor(move.to[0]));
      moves.push(move);
      if (boost) followUps.push([player, step]);
    }
    resolveMoves(game, moves, activePlayers);
    if (followUps.length && (game.covered < game.mask.length || game.finale)) {
      const survivors = activePlayers.filter(player => !player.delay);
      const extra = [];
      for (const [player, step] of followUps) {
        if (player.delay) continue;
        const move = planMove(game, player, step, true);
        if (move) extra.push(move);
      }
      resolveMoves(game, extra, survivors);
    }
    updateArea(game);
    updateFinale(game);
  }

  function playerName(value) {
    return typeof value === "string" ? value.trim().slice(0, 16) : "";
  }

  function setHuman(game, id, tint, name) {
    const player = game.players[id - 1];
    player.bot = false;
    setProfile(game, id, tint, name);
    player.aliveTicks = 0;
    player.lastDeath = null;
    player.inputBoost = false;
    player.boosting = false;
    player.boostSpent = 0;
    player.boostLocked = false;
  }

  function setProfile(game, id, tint, name) {
    const player = game.players[id - 1];
    player.name = playerName(name) || "플레이어 " + id;
    player.tint = isColor(tint) ? tint.toUpperCase() : null;
    player.color = player.tint || palette[id - 1];
  }

  function snapshot(game, knownMaskVersion) {
    const sendMask = game.ownershipVersion !== knownMaskVersion;
    if (sendMask && game.maskVersion !== game.ownershipVersion) {
      const runs = [];
      let start = 0;
      for (let end = 1; end <= game.mask.length; end++) {
        if (game.mask[end] === game.mask[start]) continue;
        runs.push((end - start) * 16 + game.mask[start]);
        start = end;
      }
      game.maskRuns = runs;
      game.maskVersion = game.ownershipVersion;
    }
    return {
      maskRuns: sendMask ? game.maskRuns : undefined, revealed: game.revealed, ownershipVersion: game.ownershipVersion,
      tick: game.tick, elapsedMs: game.elapsedMs, winner: game.winner, finishReason: game.finishReason,
      finale: game.finale, redZone: game.redZone,
      players: game.players.map(player => ({
        id: player.id, cell: player.cell, x: player.x, y: player.y, direction: player.direction, color: player.color, tint: player.tint,
        active: player.active, bot: player.bot, name: player.name, score: player.score, trail: player.trail, moving: player.moving, delay: player.delay,
        aliveTicks: player.aliveTicks, lastDeath: player.lastDeath, deathEffect: player.deathEffect,
        boostSpent: player.boostSpent, boosting: player.boosting, boostLocked: player.boostLocked
      }))
    };
  }

  const arena = {
    width, height, size, tickMs, botStepTicks, palette, directions, steps, survivalSeconds, boostSeconds, characterScale,
    defenseMs, finaleLimitMs, finaleArea, matchLimitMs, bodyRadius, trailRadius, rankPlayers,
    isColor, playerName, combineDirections, steer, detail, mapWidth, mapHeight, create, advance, changeBot, setSlot, setHuman, setProfile, snapshot
  };
  if (typeof module === "object" && module.exports) module.exports = arena;
  else window.Arena = arena;
})();

