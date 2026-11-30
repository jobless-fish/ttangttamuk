"use strict";

const $ = selector => document.querySelector(selector);
const canvas = $("#board");
const board = canvas.getContext("2d");
const worldMap = $(".world-map");
const terrain = $("#terrain").getContext("2d", { alpha: false });
const portrait = $("#character").getContext("2d");
const arenaPanel = $(".arena-panel");
const fullScreen = $("#fullscreen");
const fpsDisplay = $("#fps");
const music = GameMusic.create($("#music-toggle"));
const revealProgress = $("#reveal-progress");
const survival = $("#survival");
const lifeLand = $("#life-land");
const lifeTime = $("#life-time");
const lifeSize = $("#life-size");
const lifeBoost = $("#life-boost");
const growthDetail = $("#growth-detail");
const boostControl = $("#boost");
const finaleStatus = $("#finale-status");
const matchClock = $("#match-clock");
const resultPhoto = $("#result-photo");
const resultReveal = $("#result-reveal");
const revealMap = $("#reveal-map").getContext("2d");
const resultPodium = $("#result-podium");
const matchBar = $("#match-controls");
const backgroundMask = surface(Arena.mapWidth, Arena.mapHeight).getContext("2d");
const backgroundMaskPixels = backgroundMask.createImageData(Arena.mapWidth, Arena.mapHeight);
const addBot = $("#add-bot");
const removeBot = $("#remove-bot");
const liveInvite = $("#copy-live-invite");
const liveEdit = $("#edit-live-profile");
const zoneWarning = $("#zone-warning");
const zoneMessage = $("#zone-message");
const zoneTime = $("#zone-time");
const zoneAlarm = $("#zone-alarm");
const scoreList = $("#scores");
const startLan = $("#start-lan");
const rematch = $("#rematch");
const colorHue = $("#color-hue");
const colorLabel = $("#color-label");
const colorSample = $("#color-sample");
const playerSetup = $("#player-setup");
const profileDialog = $("#profile-dialog");
const editProfile = $("#edit-profile");
const deathMessages = {
  "own-trail": "내 이동선에 닿아 탈락했습니다.",
  cut: "상대가 내 이동선을 끊어 탈락했습니다.",
  crash: "몸끼리 부딪혀 둘 다 탈락했습니다."
};
const worldWidth = terrain.canvas.width;
const worldHeight = terrain.canvas.height;
const cellSize = worldWidth / Arena.width;
terrain.fillStyle = "#e4e8e4";
terrain.fillRect(0, 0, worldWidth, worldHeight);
const baseZoom = Arena.width / 14;
const minZoomFactor = 0.68;
let cameraZoom = baseZoom;
let zoomFactor = 1;
let targetZoomFactor = 1;
let viewWidth = worldWidth / cameraZoom;
let viewHeight = worldHeight / cameraZoom;
let cameraX = -1;
let cameraY = -1;
let viewportDirty = true;
worldMap.style.width = worldWidth + "px";
worldMap.style.height = worldHeight + "px";
new ResizeObserver(() => { viewportDirty = true; }).observe(canvas);
new ResizeObserver(() => {
  if (!matchBar.hidden) arenaPanel.style.setProperty("--match-bar-height", matchBar.offsetHeight + "px");
}).observe(matchBar);
const spriteRows = ["south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west"];
const spriteFrames = 48;
const runFps = 72;
const boostFps = 108;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const asset = new Image();
const claimed = $("#territories").getContext("2d");
const sprites = new Map();
const movement = [];
const visibleScales = [];
const runFrames = [];
const seenDeaths = [];
const deathBursts = [];
const scoreRows = new Map();
const waitingRoom = $("#waiting-room");
const waitingSlots = [];
let aim = null;
let aimDirection = null;
let lastFacing = null;
const territoryMask = new Uint8Array(Arena.mapWidth * Arena.mapHeight);
let boostKey = false;
let boostPointer = false;
let selectedTint = null;
let mode = "setup";
let game = null;
let myId = 1;
let token = null;
let lanStarted = false;
let starting = false;
let hostId = null;
let joining = false;
let setupKind = "local";
let roomId = null;
const staticHost = document.body.hasAttribute("data-static-host");
const peerSession = staticHost ? PeerRoom.session() : null;
const inviteId = staticHost ? (new URLSearchParams(location.search).get("join")
  || new URLSearchParams(location.hash.slice(1)).get("join"))
  : new URLSearchParams(location.search).get("room");
let setupAttempt = 0;
let atlasReady = false;
let nextTick = 0;
let localStartedAt = 0;
let celebrationStartedAt = null;
let changingBots = false;
let nextPoll = 0;
let polling = false;
let roomRevision = 0;
let lanRound = null;
let previousClaims = "";
let revealMapVersion = -1;
let nextRevealMap = 0;
let previousPortrait = "";
let previousScores = "";
let previousStatus = "";
let previousAmount = -1;
let foregroundVisible = false;
let fpsSince = null;
let fpsFrames = 0;
let nextSprite = 0;
let spritePixels;
const tintablePixels = [];

function surface(width, height) {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  return layer;
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

const ownTerritoryTile = surface(8, 8);
const hatch = ownTerritoryTile.getContext("2d");
hatch.strokeStyle = "#ffffff55";
hatch.lineWidth = 1;
hatch.beginPath();
hatch.moveTo(0, 8);
hatch.lineTo(8, 0);
hatch.stroke();
const ownTerritoryPattern = claimed.createPattern(ownTerritoryTile, "repeat");

function updateFullscreenButton() {
  const expanded = document.fullscreenElement === arenaPanel || arenaPanel.classList.contains("is-expanded");
  fullScreen.textContent = expanded ? "전체 화면 종료" : "전체 화면";
  fullScreen.setAttribute("aria-pressed", String(expanded));
}

fullScreen.addEventListener("click", async () => {
  if (document.fullscreenElement === arenaPanel) {
    await document.exitFullscreen();
  } else if (arenaPanel.classList.contains("is-expanded")) {
    arenaPanel.classList.remove("is-expanded");
  } else {
    try {
      await arenaPanel.requestFullscreen();
    } catch {
      arenaPanel.classList.add("is-expanded");
    }
  }
  updateFullscreenButton();
});
document.addEventListener("fullscreenchange", updateFullscreenButton);

function spriteSheet(color) {
  const key = color || "original";
  if (sprites.has(key)) return sprites.get(key);
  const sheet = surface(asset.width, asset.height);
  const draw = sheet.getContext("2d");
  if (!color) {
    draw.drawImage(asset, 0, 0);
  } else {
    if (!spritePixels) {
      const source = surface(asset.width, asset.height).getContext("2d", { willReadFrequently: true });
      source.drawImage(asset, 0, 0);
      spritePixels = source.getImageData(0, 0, asset.width, asset.height).data;
      for (let offset = 0; offset < spritePixels.length; offset += 4) {
        const r = spritePixels[offset];
        const g = spritePixels[offset + 1];
        const b = spritePixels[offset + 2];
        const alpha = spritePixels[offset + 3];
        // Recolor the teal body; preserve blue shoes, white eyes and outlines.
        if (alpha && g > r * 1.7 && Math.abs(g - b) <= 3) {
          tintablePixels.push(offset);
        }
      }
    }
    const channels = [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16));
    const pixels = draw.createImageData(sheet.width, sheet.height);
    pixels.data.set(spritePixels);
    for (const offset of tintablePixels) {
      const light = spritePixels[offset + 1] / 173;
      for (let channel = 0; channel < 3; channel++) {
        pixels.data[offset + channel] = channels[channel] * light;
      }
    }
    draw.putImageData(pixels, 0, 0);
  }
  if (sprites.size >= 20) sprites.delete(sprites.keys().next().value);
  sprites.set(key, sheet);
  return sheet;
}

function drawSprite(draw, color, direction, pose, frame, x, y, width, height = width) {
  if (!atlasReady) return;
  const column = pose === "idle" ? 0 : Math.floor(frame % spriteFrames);
  const row = spriteRows.indexOf(direction);
  draw.imageSmoothingEnabled = false;
  draw.drawImage(spriteSheet(color), column * 64, row * 64, 64, 64, x, y, width, height);
}

function drawJellySprite(draw, color, direction, pose, frame, x, y, size, now) {
  const squash = reduceMotion.matches ? 0 : pose === "run"
    ? Math.sin(frame * Math.PI / 12) * 0.10
    : Math.sin(now / 210) * 0.022;
  const width = size * (1 + squash * 0.8);
  const height = size * (1 - squash);
  drawSprite(draw, color, direction, pose, frame, x - width / 2, y + (size - height) * 0.94, width, height);
}

function tintFromHue(hue) {
  return "#" + [5, 3, 1].map(offset => {
    const position = (offset + hue / 60) % 6;
    const channel = .75 - .44 * Math.max(0, Math.min(position, 4 - position, 1));
    return Math.round(channel * 255).toString(16).padStart(2, "0").toUpperCase();
  }).join("");
}

function hueFromHex(hex) {
  const [red, green, blue] = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  if (!delta) return -1;
  const sector = max === red ? (green - blue) / delta
    : max === green ? 2 + (blue - red) / delta : 4 + (red - green) / delta;
  return Math.round(sector * 60 + 360) % 360;
}

function saveHue(angle) {
  try { localStorage.setItem("pixel-territory-color", String(angle)); } catch { /* Optional browser storage. */ }
}

function selectHue(hue) {
  const angle = Number.isFinite(hue) && hue >= 0 && hue < 360 ? Math.round(hue) % 360 : -1;
  selectedTint = angle < 0 ? null : tintFromHue(angle);
  const label = angle < 0 ? "원본" : angle + "°";
  colorHue.value = angle;
  colorHue.setAttribute("aria-valuetext", label);
  colorLabel.textContent = label;
  colorSample.hidden = !selectedTint;
  colorSample.style.backgroundColor = selectedTint || "";
  if (!profileDialog.open) saveHue(angle);
}

try {
  const saved = localStorage.getItem("pixel-territory-color");
  if (Arena.isColor(saved)) selectHue(hueFromHex(saved));
  else if (saved?.startsWith("{")) selectHue(JSON.parse(saved)?.h);
  else selectHue(saved ? Number(saved) : -1);
} catch { selectHue(-1); }
colorHue.addEventListener("input", () => selectHue(Number(colorHue.value)));

asset.addEventListener("load", () => {
  atlasReady = true;
  if (waitingForStart()) renderWaitingRoom();
});
asset.addEventListener("error", () => showMessage("캐릭터 이미지를 불러오지 못했습니다."));
asset.src = "assets/teal-spritesheet_8dir.png";

function drawTerritories(mask, players) {
  const width = Arena.mapWidth, height = Arena.mapHeight;
  const stride = width + 1;
  const scale = cellSize / Arena.detail;
  const edges = new Map();
  const paths = players.map(() => new Path2D());

  // Trace each owner's boundary as a continuous path, including holes.
  function edge(id, x, y, direction) {
    const key = (id * (height + 1) + y) * stride + x;
    edges.set(key, (edges.get(key) || 0) | (1 << direction));
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, id = mask[i];
      if (!id) continue;
      if (!y || mask[i - width] !== id) edge(id, x, y, 0);
      if (x === width - 1 || mask[i + 1] !== id) edge(id, x + 1, y, 1);
      if (y === height - 1 || mask[i + width] !== id) edge(id, x + 1, y + 1, 2);
      if (!x || mask[i - 1] !== id) edge(id, x, y + 1, 3);
    }
  }
  const offsets = [1, stride, -1, -stride];
  for (const [start, bits] of edges) {
    const id = Math.floor(start / stride / (height + 1));
    const path = paths[id - 1];
    let point = start, direction = Math.log2(bits & -bits);
    const vertices = [];
    do {
      const remaining = edges.get(point) & ~(1 << direction);
      if (remaining) edges.set(point, remaining);
      else edges.delete(point);
      vertices.push([point % stride, Math.floor(point / stride) % (height + 1)]);
      point += offsets[direction];
      if (point === start) break;
      const next = edges.get(point);
      direction = [1, 0, 3, 2].map(turn => (direction + turn) % 4)
        .find(candidate => next & (1 << candidate));
    } while (direction !== undefined);
    // Average adjacent samples to remove the fine stair steps without rounding large features.
    const count = vertices.length;
    for (let i = 0; i < count; i++) {
      const prev = vertices[(i + count - 1) % count], current = vertices[i], next = vertices[(i + 1) % count];
      const smooth = axis => (prev[axis] + 2 * current[axis] + next[axis]) * scale / 4;
      if (i === 0) path.moveTo(smooth(0), smooth(1));
      else path.lineTo(smooth(0), smooth(1));
    }
    path.closePath();
  }
  for (const player of players) {
    const path = paths[player.id - 1];
    claimed.fillStyle = player.color + (player.id === myId ? "F2" : "C9");
    claimed.fill(path, "evenodd");
  }
  const mine = paths[myId - 1];
  claimed.fillStyle = ownTerritoryPattern;
  claimed.fill(mine, "evenodd");

  // Draw outlines after all fills so bordering owners do not paint over them.
  claimed.lineJoin = "round";
  claimed.strokeStyle = "#384640";
  claimed.lineWidth = 0.85;
  for (const player of players) {
    if (player.id !== myId) claimed.stroke(paths[player.id - 1]);
  }
  claimed.strokeStyle = "#303b36";
  claimed.lineWidth = 1.6;
  claimed.stroke(mine);
  claimed.strokeStyle = "#fff8e8";
  claimed.lineWidth = 0.45;
  claimed.stroke(mine);
}

function updateMovement(now) {
  for (const player of game.players) {
    const index = player.id - 1;
    if (!player.active) {
      movement[index] = visibleScales[index] = runFrames[index] = undefined;
      continue;
    }
    const current = movement[index];
    const x = player.x * cellSize;
    const y = player.y * cellSize;
    // Ignore the remainder of a movement already in flight after releasing the pointer.
    // Server-confirmed respawns still replace the local position.
    if (player.id === myId && current && !aimDirection && !player.delay && !current.delay) continue;
    if (current?.x === x && current.y === y && current.delay === player.delay) continue;
    const canSlide = current && !current.delay && !player.delay &&
      Math.hypot(current.x - x, current.y - y) <= cellSize * 3;
    const ratio = canSlide ? movementProgress(current, now) : 1;
    movement[index] = {
      cell: player.cell, x, y, started: now, duration: Arena.tickMs * (player.bot ? Arena.botStepTicks : 1),
      delay: player.delay,
      fromX: canSlide ? current.fromX + (current.x - current.fromX) * ratio : x,
      fromY: canSlide ? current.fromY + (current.y - current.fromY) * ratio : y
    };
  }
}

function movementProgress(position, now) {
  return Math.max(0, Math.min(1, (now - position.started) / position.duration));
}

function stopVisibleMovement() {
  const position = movement[myId - 1];
  if (!position) return;
  const ratio = movementProgress(position, lastDrawTime);
  position.x = position.fromX = position.fromX + (position.x - position.fromX) * ratio;
  position.y = position.fromY = position.fromY + (position.y - position.fromY) * ratio;
}

function followPlayer(now) {
  const position = movement[myId - 1];
  const ratio = movementProgress(position, now);
  const x = position.fromX + (position.x - position.fromX) * ratio;
  const y = position.fromY + (position.y - position.fromY) * ratio;
  const left = Math.max(0, Math.min(worldWidth - viewWidth, x - viewWidth / 2));
  const top = Math.max(0, Math.min(worldHeight - viewHeight, y - viewHeight / 2));
  if (left === cameraX && top === cameraY) return;
  if (cameraX === -1) worldMap.classList.add("is-following");
  cameraX = left;
  cameraY = top;
  worldMap.style.transform = `translate(${-left * cameraZoom}px, ${-top * cameraZoom}px) scale(${cameraZoom})`;
}

function resizeViewport(now) {
  if (viewportDirty) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  } else if (zoomFactor === targetZoomFactor || game.winner) return;
  viewportDirty = false;
  const elapsed = Math.max(0, Math.min(80, now - lastDrawTime));
  zoomFactor += (targetZoomFactor - zoomFactor) * (reduceMotion.matches ? 1 : 1 - Math.exp(-elapsed / 100));
  if (Math.abs(targetZoomFactor - zoomFactor) < 0.001) zoomFactor = targetZoomFactor;
  const { width, height } = canvas;
  const framingWidth = Math.min(width, height * 4 / 3);
  cameraZoom = Math.max(zoomFactor * framingWidth / (14 * cellSize), width / worldWidth, height / worldHeight);
  viewWidth = width / cameraZoom;
  viewHeight = height / cameraZoom;
  cameraX = cameraY = -1;
  if (!game.winner && movement[myId - 1]) followPlayer(lastDrawTime);
}

let zoneCue = null;

function redZoneElapsed(zone, now) {
  if (zoneCue?.phase !== zone.phase || zoneCue.started !== zone.started) {
    const delay = Math.max(0, game.tick * Arena.tickMs - zone.started);
    zoneCue = { phase: zone.phase, started: zone.started, time: now - delay };
  }
  return now - zoneCue.time;
}

function drawRedZone(zone, elapsed) {
  const x = (zone.cell % Arena.width + .5) * cellSize;
  const y = (Math.floor(zone.cell / Arena.width) + .5) * cellSize;
  const radius = (zone.radius + .5) * cellSize;
  const warning = zone.phase === "warning";
  const extent = radius * (warning ? 1 : 1.15);
  if (x + extent < cameraX || x - extent > cameraX + viewWidth ||
      y + extent < cameraY || y - extent > cameraY + viewHeight) return false;
  if (!warning) {
    const progress = elapsed / (zone.until - zone.started);
    groundExplosion(board, x, y, radius, progress, reduceMotion.matches);
    return true;
  }
  board.beginPath();
  board.arc(x, y, radius, 0, 2 * Math.PI);
  board.fillStyle = "#b75d523f";
  board.strokeStyle = "#d18b7f";
  board.lineWidth = 3 / cameraZoom;
  board.fill();
  board.stroke();
  return true;
}

function updateZoneWarning(zone, elapsed = 0) {
  if (!zone) {
    if (!zoneWarning.hidden) zoneWarning.hidden = true;
    zoneAlarm.hidden = true;
    return;
  }
  const warning = zone.phase === "warning";
  setText(zoneMessage, warning ? "레드존 경고" : "레드존 · 점령 해제");
  const duration = zone.until - zone.started;
  const remaining = Math.max(0, duration - elapsed);
  setText(zoneTime, warning ? String(Math.max(1, Math.ceil(remaining / (duration / 5)))) : "");
  zoneAlarm.hidden = !warning || remaining > 1000;
  if (!zoneAlarm.hidden) zoneAlarm.style.setProperty("--alarm-scale", 1 + (1 - remaining / 1000) * 1.1);
  if (zoneWarning.hidden) zoneWarning.hidden = false;
}

function drawMatch(players, now) {
  followPlayer(now);
  board.clearRect(0, 0, canvas.width, canvas.height);
  board.setTransform(cameraZoom, 0, 0, cameraZoom, -cameraX * cameraZoom, -cameraY * cameraZoom);
  const zone = game.redZone;
  if (zone) {
    const elapsed = redZoneElapsed(zone, now);
    updateZoneWarning(drawRedZone(zone, elapsed) ? zone : null, elapsed);
  } else {
    zoneCue = null;
    updateZoneWarning(null);
  }
  board.lineWidth = 8 / cameraZoom;
  board.lineCap = "round";
  for (const player of players) {
    if (!player.trail.length) continue;
    const position = movement[player.id - 1];
    const ratio = movementProgress(position, now);
    const tipX = position.fromX + (position.x - position.fromX) * ratio;
    const tipY = position.fromY + (position.y - position.fromY) * ratio;
    let trim = Math.hypot(position.x - tipX, position.y - tipY) / cellSize;
    let end = player.trail.length - 1;
    while (end > 0 && trim > 0) {
      const a = player.trail[end - 1], b = player.trail[end];
      const segment = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (trim < segment) break;
      trim -= segment;
      end--;
    }
    board.strokeStyle = player.color;
    board.lineWidth = Arena.trailRadius * cellSize * 2;
    board.lineJoin = "round";
    board.beginPath();
    for (let i = 0; i < end; i++) {
      const [x, y] = player.trail[i];
      if (i === 0) board.moveTo(x * cellSize, y * cellSize);
      else board.lineTo(x * cellSize, y * cellSize);
    }
    if (end === 0) continue;
    board.lineTo(tipX, tipY);
    board.stroke();
  }
  const spriteScale = cameraZoom / baseZoom;
  board.setTransform(spriteScale, 0, 0, spriteScale, 0, 0);
  const nameplates = [];
  for (const player of players) {
    if (player.active && player.id !== myId) drawPlayer(player, now, spriteScale, nameplates);
  }
  drawPlayer(players[myId - 1], now, spriteScale, nameplates);
  board.resetTransform();
  paintDeathEffects(now, spriteScale);
  drawNameplates(nameplates);
}

function syncDeathEffects(now, show = true) {
  let soundLevel = 0;
  for (const player of game.players) {
    const effect = player.deathEffect;
    const index = player.id - 1;
    if (!effect || effect.id === seenDeaths[index]) continue;
    seenDeaths[index] = effect.id;
    if (!show || (game.tick - effect.tick) * Arena.tickMs > 420) continue;
    const mine = player.id === myId;
    const x = effect.x * cellSize;
    const y = effect.y * cellSize;
    const size = (mine ? 96 : 72) * effect.scale;
    deathBursts.push({ ...effect, x, y, size, born: now, frame: Math.floor(runFrames[index] ?? 0) });
    if (mine) soundLevel = .74;
    else if (cameraX !== -1 && x >= cameraX && x <= cameraX + viewWidth && y >= cameraY && y <= cameraY + viewHeight) {
      soundLevel = Math.max(soundLevel, .33);
    }
  }
  if (soundLevel) music.playDeath(soundLevel);
}

function paintDeathEffects(now, spriteScale) {
  const duration = reduceMotion.matches ? 240 : 660;
  for (let i = deathBursts.length - 1; i >= 0; i--) {
    const effect = deathBursts[i];
    const age = now - effect.born;
    if (age >= duration) {
      deathBursts.splice(i, 1);
      continue;
    }
    const x = (effect.x - cameraX) * cameraZoom;
    const y = (effect.y - cameraY) * cameraZoom;
    const size = effect.size * spriteScale;
    const margin = size * 2;
    if (x < -margin || x > canvas.width + margin || y < -margin || y > canvas.height + margin) continue;
    const texture = atlasReady ? spriteSheet(effect.tint) : null;
    drawDeathBurst(board, x, y, size, age, effect.id, texture, effect.frame,
      Math.max(0, spriteRows.indexOf(effect.direction)), reduceMotion.matches);
  }
}

function drawPlayer(player, now, spriteScale, nameplates) {
  const index = player.id - 1;
  if (player.delay) {
    visibleScales[index] = 1;
    runFrames[index] = 0;
    if (player.id === myId) setText(lifeSize, "100%");
    return;
  }
  const position = movement[index];
  const ratio = movementProgress(position, now);
  const x = (position.fromX + (position.x - position.fromX) * ratio - cameraX) * baseZoom;
  const y = (position.fromY + (position.y - position.fromY) * ratio - cameraY) * baseZoom;
  const mine = player.id === myId;
  const targetScale = Arena.characterScale(player);
  const previousScale = visibleScales[index] ?? 1;
  const elapsed = Math.max(0, Math.min(100, now - lastDrawTime));
  const scale = previousScale + (targetScale - previousScale) * (1 - Math.exp(-elapsed / 220));
  visibleScales[index] = scale;
  if (mine) setText(lifeSize, Math.round(scale * 100) + "%");
  const size = (mine ? 96 : 72) * scale;
  const moving = mine ? Boolean(aimDirection) : player.moving;
  const pose = moving && !reduceMotion.matches ? "run" : "idle";
  if (moving) runFrames[index] = ((runFrames[index] ?? index * 3) + elapsed * (player.boosting ? boostFps : runFps) / 1000) % spriteFrames;
  const halfWidth = size * .4;
  if (x < -halfWidth || x > canvas.width / spriteScale + halfWidth || y < -12 || y > canvas.height / spriteScale + size) return;
  board.beginPath();
  const contact = Arena.bodyRadius * cellSize * baseZoom;
  board.ellipse(x, y, contact, contact * 0.5, 0, 0, 2 * Math.PI);
  board.fillStyle = "#22251bc9";
  board.fill();
  board.strokeStyle = player.boosting ? "#D8BC80" : player.color;
  board.lineWidth = player.boosting ? 3.5 : mine ? 2.5 : 1.5;
  board.stroke();
  const top = Math.max(-size * .18, y - size * .91);
  const facing = mine ? lastFacing || player.direction : player.direction;
  drawJellySprite(board, player.tint, facing, pose, runFrames[index] ?? 0, x, top, size, now);
  if (!player.bot) nameplates.push({ name: playerName(player), x: x * spriteScale, y: top * spriteScale });
}

function drawNameplates(nameplates) {
  const height = 22;
  const gap = 4;
  const maxWidth = Math.max(0, Math.min(190, canvas.width - gap * 2));
  if (maxWidth <= 16 || canvas.height < height + gap * 2) return;
  board.font = "bold 15px MulmaruMono, system-ui";
  board.textAlign = "center";
  board.textBaseline = "middle";
  const placed = [];
  for (const { name, x, y } of nameplates.reverse()) {
    const width = Math.min(maxWidth, Math.ceil(board.measureText(name).width) + 16);
    const left = Math.max(gap, Math.min(canvas.width - width - gap, x - width / 2));
    const bottom = canvas.height - height - gap;
    const preferred = Math.max(gap, Math.min(bottom, y - height - gap));
    const overlaps = top => placed.some(badge => left < badge.right + gap && left + width + gap > badge.left &&
      top < badge.top + height + gap && top + height + gap > badge.top);
    let top = preferred;
    for (let offset = height + gap; overlaps(top) && offset <= canvas.height; offset += height + gap) {
      const above = preferred - offset;
      const below = preferred + offset;
      if (above >= gap && !overlaps(above)) top = above;
      else if (below <= bottom && !overlaps(below)) top = below;
    }
    placed.push({ left, right: left + width, top });
    board.beginPath();
    board.roundRect(left, top, width, height, 5);
    board.fillStyle = "#282622";
    board.fill();
    board.strokeStyle = "#fffaf0";
    board.lineWidth = 1;
    board.stroke();
    board.fillStyle = "#fffaf0";
    board.fillText(name, left + width / 2, top + height / 2 + 1, width - 16);
  }
}

function waitingForStart() {
  return mode === "lan" && !lanStarted;
}

function renderWaitingRoom() {
  const slots = $("#waiting-slots");
  for (const player of game.players) {
    const index = player.id - 1;
    if (!waitingSlots[index]) {
      const item = document.createElement("li");
      const number = document.createElement("span");
      const figure = document.createElement("canvas");
      const placeholder = document.createElement("span");
      const name = document.createElement("strong");
      const host = document.createElement("span");
      number.className = "slot-number";
      number.textContent = String(player.id).padStart(2, "0");
      figure.width = figure.height = 64;
      figure.setAttribute("aria-hidden", "true");
      placeholder.className = "slot-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      name.className = "slot-name";
      host.className = "slot-host";
      host.textContent = "방장";
      item.append(number, figure, placeholder, name, host);
      slots.append(item);
      waitingSlots[index] = { item, figure, placeholder, name, host, draw: figure.getContext("2d") };
    }
    const slot = waitingSlots[index];
    const isHost = player.active && player.id === hostId;
    const isMe = player.active && player.id === myId;
    const key = JSON.stringify([player.active, player.bot, player.name, player.tint, player.color, isHost, isMe, atlasReady]);
    if (key === slot.key) continue;
    slot.key = key;
    slot.item.classList.toggle("occupied", player.active);
    slot.item.classList.toggle("mine", isMe);
    slot.item.style.setProperty("--slot-color", player.color);
    slot.name.textContent = player.active ? playerName(player) : "빈 자리";
    slot.name.title = player.active ? slot.name.textContent : "";
    slot.host.hidden = !isHost;
    slot.figure.hidden = !player.active || !atlasReady;
    slot.placeholder.hidden = !slot.figure.hidden;
    slot.draw.clearRect(0, 0, 64, 64);
    if (!slot.figure.hidden) drawSprite(slot.draw, player.tint, "south", "idle", 0, 0, 0, 64);
  }
}

function updateMatchInfo() {
  if (!game) return;
  const waiting = waitingForStart();
  if (mode !== "setup") document.body.dataset.scene = waiting ? "waiting" : "match";
  waitingRoom.hidden = !waiting;
  arenaPanel.hidden = waiting;
  music.setActive(mode !== "setup" && !waiting && !game.winner);
  if (waiting) {
    const host = myId === hostId;
    const occupied = game.players.filter(player => player.active);
    setText($("#mode-label"), staticHost ? "브라우저 멀티 대기실" : "LAN 대기실");
    setText($("#waiting-count"), occupied.length + " / " + game.players.length + "자리");
    startLan.hidden = !host;
    addBot.hidden = removeBot.hidden = !host;
    addBot.disabled = changingBots || occupied.length === game.players.length;
    removeBot.disabled = changingBots || !occupied.some(player => player.bot);
    $("#room-invite").hidden = staticHost && !host;
    renderWaitingRoom();
    return;
  }
  const leader = game.finale?.leader;
  const winner = game.winner;
  const timedOut = game.finishReason === "timeout";
  const signature = [leader, winner, ...game.players.map(player => [player.active, player.score, player.color, player.bot, player.name].join(","))].join("|");
  const host = mode === "lan" && myId === hostId;
  const seconds = winner ? 0 : Math.max(0, Math.ceil((Arena.matchLimitMs - game.elapsedMs) / 1000));
  setText(matchClock, Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0"));
  liveInvite.hidden = !host || Boolean(winner);
  liveEdit.hidden = mode !== "lan" || Boolean(winner);
  const showSurvival = !winner;
  survival.hidden = !showSurvival;
  if (showSurvival) updateSurvival(game.players[myId - 1]);
  updateFinaleInfo();
  const phase = winner ? "result" : game.finale ? "finale" : "playing";
  const statusKey = [winner, host, phase].join();
  if (previousStatus !== statusKey) {
    const previousPhase = arenaPanel.dataset.phase;
    previousStatus = statusKey;
    arenaPanel.dataset.phase = phase;
    setText($("#mode-label"), mode === "local" ? "13봇 개인전" : staticHost ? "브라우저 멀티" : "LAN 경기");
    rematch.hidden = !winner || (mode === "lan" && !host);
    rematch.textContent = mode === "lan" ? "새 경기 시작" : "다시 플레이";
    $("#match-status").textContent = winner ? (timedOut ? "3분 종료 · 점령한 영역 공개"
      : playerName(game.players[winner - 1]) + " 승리 · 배경 전체 공개")
      : "누른 채 이동 · 놓으면 정지 · Space 가속 · 휠로 시점 조절";
    boostControl.hidden = Boolean(winner);
    resultPodium.hidden = !winner;
    if (winner) {
      closeProfile();
      $("#score-panel").open = false;
      celebrationStartedAt = performance.now();
      renderResultBackground();
    } else if (previousPhase === "result") {
      celebrationStartedAt = null;
      $("#score-panel").open = true;
    }
  }
  if (previousScores === signature) return;
  previousScores = signature;
  const ordered = Arena.rankPlayers(game.players, winner ?? leader);
  if (winner) renderPodium(ordered);
  const topScore = Math.max(1, ordered[0]?.score ?? 0);
  const rows = ordered.map((player, index) => {
    if (!scoreRows.has(player.id)) {
      const item = document.createElement("li");
      const [rank, chip, name, score] = Array.from({ length: 4 }, () => document.createElement("span"));
      rank.className = "score-rank";
      chip.className = "score-chip";
      name.className = "score-name";
      score.className = "score-count";
      item.append(rank, chip, name, score);
      scoreRows.set(player.id, { item, rank, chip, name, score });
    }
    const { item, rank, chip, name, score } = scoreRows.get(player.id);
    item.classList.toggle("mine", player.id === myId);
    item.style.setProperty("--score-fill", Math.round(player.score / topScore * 100) + "%");
    chip.style.backgroundColor = player.color;
    setText(rank, String(index + 1));
    setText(name, playerName(player));
    setText(score, formatScore(player));
    return item;
  });
  if (rows.length !== scoreList.children.length || rows.some((row, index) => scoreList.children[index] !== row)) scoreList.replaceChildren(...rows);
}

function formatScore(player) {
  return player.score.toFixed(1).replace(/\.0$/, "") + "칸";
}

function renderPodium(ordered) {
  const rows = Array.from({ length: 3 }, (_, index) => {
    const player = ordered[index];
    const item = document.createElement("li");
    const [rank, chip, name, score] = Array.from({ length: 4 }, () => document.createElement("span"));
    [rank.className, chip.className, name.className, score.className] = ["score-rank", "score-chip", "score-name", "score-count"];
    rank.textContent = (index + 1) + "위";
    name.textContent = player ? playerName(player) : "—";
    if (player) {
      chip.style.backgroundColor = player.color;
      score.textContent = formatScore(player);
    }
    item.append(rank, chip, name, score);
    return item;
  });
  $("#result-ranks").replaceChildren(...rows);
}

function renderResultBackground() {
  const masked = game?.finishReason === "timeout";
  resultPhoto.hidden = masked;
  resultReveal.hidden = !masked;
  if (!masked || !resultPhoto.naturalWidth) return;
  resultReveal.width = resultPhoto.naturalWidth;
  resultReveal.height = resultPhoto.naturalHeight;
  drawRevealedPhoto(resultReveal.getContext("2d"));
}

function drawRevealedPhoto(context) {
  const mask = game.mask || territoryMask;
  const alpha = backgroundMaskPixels.data;
  for (let i = 0; i < mask.length; i++) alpha[i * 4 + 3] = mask[i] ? 255 : 0;
  backgroundMask.putImageData(backgroundMaskPixels, 0, 0);
  const { width, height } = context.canvas;
  context.drawImage(resultPhoto, 0, 0, width, height);
  context.globalCompositeOperation = "destination-in";
  context.imageSmoothingEnabled = false;
  context.drawImage(backgroundMask.canvas, 0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.globalCompositeOperation = "source-over";
}

resultPhoto.addEventListener("load", renderResultBackground);

function updateFinaleInfo() {
  const finale = game.finale;
  finaleStatus.hidden = !finale || Boolean(game.winner);
  if (finaleStatus.hidden) return;
  let detail;
  if (finale.defendedSince === null) {
    const remaining = Arena.finaleLimitMs - (game.tick - finale.started) * Arena.tickMs;
    detail = "최종전 · 빈 땅을 채우면 방어 재개 · 마감 " + Math.max(0, Math.ceil(remaining / 1000)) + "초";
  } else {
    const hold = Arena.defenseMs - (game.tick - finale.defendedSince) * Arena.tickMs;
    const limit = Arena.finaleLimitMs - (game.tick - finale.started) * Arena.tickMs;
    const seconds = Math.max(0, Math.ceil(Math.min(hold, limit) / 1000));
    const leader = finale.leader === myId ? "내가 선두" : playerName(game.players[finale.leader - 1]) + " 선두";
    detail = "최종전 · " + leader + " · " + (seconds ? (limit < hold ? "최종 마감 " : "방어 ") + seconds + "초"
      : game.redZone?.phase === "warning" ? "레드존 판정 대기" : "결과 확인 중");
  }
  if (finaleStatus.textContent !== detail) finaleStatus.textContent = detail;
}

function updateSurvival(player) {
  const seconds = Math.floor(Arena.survivalSeconds(player));
  setText(lifeLand, player.score.toFixed(1).replace(/\.0$/, "") + "칸");
  setText(lifeTime, seconds + "초");
  setText(lifeBoost, Arena.boostSeconds(player).toFixed(1).replace(/\.0$/, "") + "초");

  const death = seconds < 3 && deathMessages[player.lastDeath];
  const detail = death ? death + " 영토와 크기 초기화"
    : player.boosting ? "가속 중"
    : player.boostLocked ? "가속치 부족 · 가속 키를 놓으세요"
    : seconds < 8 ? "내 선은 내가, 상대 선은 주인이, 몸 충돌은 둘 다 탈락"
    : "생존 시간과 영토에 따라 크기가 커집니다.";
  const active = String(player.boosting);
  if (boostControl.dataset.active !== active) boostControl.dataset.active = active;
  if (growthDetail.textContent !== detail) {
    growthDetail.textContent = detail;
    growthDetail.classList.toggle("loss", Boolean(death));
  }
}

function playerName(player) {
  return player.bot ? "봇 " + player.id : player.name || "플레이어 " + player.id;
}

function paintTerrain(now) {
  const percentage = game.winner && game.finishReason !== "timeout" ? 100 : Math.floor(game.revealed / Arena.size * 100);
  if (previousAmount !== percentage) {
    previousAmount = percentage;
    $("#amount").textContent = percentage + "%";
    revealProgress.value = percentage;
  }
  const claimsKey = [game.ownershipVersion, game.winner, previousScores].join("|");
  if (claimsKey !== previousClaims) {
    previousClaims = claimsKey;
    claimed.clearRect(0, 0, worldWidth, worldHeight);
    if (!game.winner) {
      drawTerritories(game.mask || territoryMask, game.players);
    }
  }
  if (!game.winner && resultPhoto.naturalWidth && revealMapVersion !== game.ownershipVersion && now >= nextRevealMap) {
    drawRevealedPhoto(revealMap);
    revealMapVersion = game.ownershipVersion;
    nextRevealMap = now + 125;
  }
}

function showMessage(message) {
  $("#lobby-message").textContent = message;
  $("#lobby-message").hidden = !message;
}

function changeMode(value) {
  mode = value;
  const setup = mode === "setup";
  if (setup) music.setActive(false);
  if (setup) zoomFactor = targetZoomFactor = 1;
  document.body.dataset.scene = setup ? "setup" : "match";
  $("#lobby").hidden = !setup;
  $(".site-header").hidden = setup;
  $(".layout").hidden = setup;
  if (!setup) $("#score-panel").open = true;
  if (setup) waitingRoom.hidden = true;
  $("#match-controls").hidden = setup;
  if (setup) arenaPanel.dataset.phase = "lobby";
  clearInput();
  lastFacing = null;
  previousClaims = "";
  revealMapVersion = -1;
  nextRevealMap = 0;
  previousScores = "";
  previousStatus = "";
  celebrationStartedAt = null;
  viewportDirty = true;
  zoneCue = null;
  updateZoneWarning(null);
  movement.length = 0;
  visibleScales.length = 0;
  runFrames.length = 0;
  seenDeaths.length = deathBursts.length = 0;
  if (game) updateMovement(performance.now());
  if (game) syncDeathEffects(performance.now(), false);
  updateMatchInfo();
}

function startLocalGame() {
  game = Arena.create();
  myId = 1;
  Arena.setHuman(game, myId, selectedTint, $("#player-name").value);
  changeMode("local");
  localStartedAt = performance.now();
  nextTick = localStartedAt + Arena.tickMs;
  $("#arena-title").focus();
}

rematch.addEventListener("click", () => {
  if (mode === "local") startLocalGame();
  else startLanGame(rematch);
});

async function post(path, data) {
  if (peerSession) return peerSession.request(path, data);
  const response = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: roomId, ...data })
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "서버에 연결할 수 없습니다.");
  return body;
}

function updateRoom(room) {
  const newRound = lanRound !== room.round || (game && room.game.tick < game.tick);
  if (newRound) {
    movement.length = 0;
    visibleScales.length = 0;
    runFrames.length = 0;
    seenDeaths.length = deathBursts.length = 0;
    zoneCue = null;
    previousClaims = "";
    revealMapVersion = -1;
    nextRevealMap = 0;
  }
  if (room.game.maskRuns) {
    let offset = 0;
    for (const run of room.game.maskRuns) {
      const count = run >> 4;
      territoryMask.fill(run & 15, offset, offset + count);
      offset += count;
    }
  }
  const wasWaiting = waitingForStart();
  game = room.game;
  game.elapsedMs ??= game.tick * Arena.tickMs;
  for (const player of game.players) player.active ??= room.started || !player.bot;
  lanRound = room.round;
  hostId = room.host;
  lanStarted = room.started;
  if (lanStarted) {
    const now = performance.now();
    syncDeathEffects(now, !newRound && mode === "lan" && !game.winner);
    updateMovement(now);
  }
  updateMatchInfo();
  if (wasWaiting && lanStarted) {
    closeProfile();
    $("#arena-title").focus();
  }
}

function openSetup(kind) {
  setupKind = kind;
  const label = { create: "방 만들기", local: "싱글플레이", join: "방 참가" }[kind];
  $("#back-menu").textContent = "← 메인 화면";
  $("#main-menu").hidden = true;
  $("#player-setup").hidden = false;
  $("#setup-title").textContent = label;
  $("#confirm-setup").textContent = kind === "local" ? "경기 시작" : label;
  showMessage("");
  $("#player-name").focus();
}

function showMainMenu() {
  $("#player-setup").hidden = true;
  $("#main-menu").hidden = false;
  $("#game-title").focus();
}

$("#create-room").addEventListener("click", () => openSetup("create"));
$("#local-game").addEventListener("click", () => openSetup("local"));
$("#back-menu").addEventListener("click", () => {
  if (profileDialog.open) {
    closeProfile();
    return;
  }
  if (joining && peerSession && setupKind === "join") {
    setupAttempt++;
    peerSession.close();
    joining = false;
    $("#confirm-setup").disabled = false;
  }
  if (!joining) showMainMenu();
});

const nameField = $("#player-name");
try { nameField.value = localStorage.getItem("ttang-name") || ""; } catch { /* Storage is optional. */ }
if (inviteId) openSetup("join");

let previousProfile;
let savingProfile = false;

function openProfile() {
  if (mode !== "lan" || game?.winner) return;
  clearInput();
  previousProfile = { name: nameField.value, hue: Number(colorHue.value), placeholder: nameField.placeholder };
  nameField.placeholder = playerName(game.players[myId - 1]);
  profileDialog.append(playerSetup);
  playerSetup.hidden = false;
  $("#setup-title").textContent = "이름·색상 변경";
  $("#back-menu").textContent = "취소";
  $("#confirm-setup").textContent = "저장";
  showMessage("");
  profileDialog.showModal();
  nameField.focus();
}

editProfile.addEventListener("click", openProfile);
liveEdit.addEventListener("click", openProfile);

function closeProfile() {
  if (!profileDialog.open) return;
  const draft = previousProfile;
  nameField.value = draft.name;
  nameField.placeholder = draft.placeholder;
  selectHue(draft.hue);
  previousProfile = null;
  playerSetup.hidden = true;
  profileDialog.close();
  $("#lobby").append(playerSetup);
  $("#back-menu").disabled = $("#confirm-setup").disabled = false;
}

profileDialog.addEventListener("cancel", event => {
  event.preventDefault();
  if (!savingProfile) closeProfile();
});

playerSetup.addEventListener("submit", event => {
  event.preventDefault();
  if (profileDialog.open) saveProfile();
  else submitSetup();
});

async function saveProfile() {
  if (mode !== "lan" || game?.winner || savingProfile) return;
  const requestToken = token;
  const name = Arena.playerName(nameField.value);
  const hue = Number(colorHue.value);
  const draft = previousProfile;
  savingProfile = true;
  $("#back-menu").disabled = $("#confirm-setup").disabled = true;
  showMessage("저장 중입니다.");
  try {
    await post("/api/profile", { token: requestToken, name, tint: selectedTint });
    if (token !== requestToken) return;
    try { localStorage.setItem("ttang-name", name); } catch { /* Storage is optional. */ }
    saveHue(hue);
    draft.name = name;
    draft.hue = hue;
    closeProfile();
    // The match can begin while the save response is in transit.
    nameField.value = name;
    selectHue(hue);
  } catch (error) {
    if (token === requestToken && profileDialog.open) showMessage(error.message);
  } finally {
    savingProfile = false;
    if (profileDialog.open) $("#back-menu").disabled = $("#confirm-setup").disabled = false;
  }
}

async function submitSetup() {
  if (joining) return;
  const name = Arena.playerName(nameField.value);
  try { localStorage.setItem("ttang-name", name); } catch { /* Storage is optional. */ }
  if (setupKind === "local") {
    startLocalGame();
    return;
  }
  if (location.protocol === "file:") {
    showMessage("방을 만들거나 참가하려면 node server.js로 실행한 주소를 열어 주세요.");
    return;
  }

  joining = true;
  const attempt = ++setupAttempt;
  $("#confirm-setup").disabled = true;
  $("#back-menu").disabled = !peerSession || setupKind !== "join";
  const joiningByInvite = setupKind === "join";
  showMessage(peerSession ? (joiningByInvite ? "방장에게 연결하는 중입니다." : "방을 만드는 중입니다.") : "");
  try {
    const player = { room: joiningByInvite ? inviteId : null, tint: selectedTint, name };
    let entry;
    if (!peerSession) entry = await post(joiningByInvite ? "/api/join" : "/api/create", player);
    else entry = await (joiningByInvite ? peerSession.join(inviteId, player) : peerSession.create(player));
    if (attempt !== setupAttempt) return;
    token = entry.token;
    roomId = entry.room;
    myId = entry.id;
    setText($("#room-code"), roomId);
    if (peerSession && entry.inviteId) {
      const invite = new URL(location.href);
      invite.hash = "";
      invite.search = "";
      invite.searchParams.set("join", entry.inviteId);
      $("#invite-link").value = invite.href;
    } else if (!peerSession) {
      const invite = new URL("/", location.href);
      if (entry.address && ["localhost", "127.0.0.1", "[::1]"].includes(invite.hostname)) invite.hostname = entry.address;
      invite.searchParams.set("room", roomId);
      $("#invite-link").value = invite.href;
    }
    setText($("#invite-status"), entry.inviteId ? "이 링크 하나로 친구들을 초대할 수 있어요." : "");
    const room = await post("/api/state", { token });
    if (attempt !== setupAttempt) return;
    updateRoom(room);
    changeMode("lan");
    nextPoll = performance.now();
    setText($("#waiting-status"), myId === room.host ? "준비되면 시작하기를 누르세요." : "방장이 시작할 때까지 기다리는 중입니다.");
    $(room.started ? "#arena-title" : "#waiting-title").focus();
  } catch (error) {
    if (attempt !== setupAttempt) return;
    if (peerSession) peerSession.close();
    else if (token) post("/api/leave", { token }).catch(() => {});
    token = null;
    roomId = null;
    showMessage(error instanceof SyntaxError ? "LAN 게임 서버 주소에서 다시 시도하세요." : error.message);
  } finally {
    if (attempt === setupAttempt) {
      joining = false;
      $("#confirm-setup").disabled = false;
      $("#back-menu").disabled = false;
    }
  }
}

$("#copy-invite").addEventListener("click", async () => {
  const link = $("#invite-link");
  try {
    await navigator.clipboard.writeText(link.value);
    setText($("#invite-status"), "복사했습니다.");
  } catch {
    link.focus();
    link.select();
    setText($("#invite-status"), "선택된 링크를 복사해 주세요.");
  }
});

liveInvite.addEventListener("click", async () => {
  const link = $("#invite-link").value;
  try {
    await navigator.clipboard.writeText(link);
    setText(liveInvite, "복사했습니다.");
    setTimeout(() => setText(liveInvite, "초대 링크 복사"), 1500);
  } catch {
    window.prompt("초대 링크를 복사해 주세요.", link);
  }
});

async function changeBot(add) {
  if (!waitingForStart() || changingBots) return;
  const requestToken = token;
  changingBots = true;
  addBot.disabled = removeBot.disabled = true;
  try {
    await post("/api/bot", { token: requestToken, add });
    if (token === requestToken && waitingForStart()) {
      setText($("#waiting-status"), add ? "봇을 추가했습니다." : "봇을 뺐습니다.");
    }
  } catch (error) {
    if (token === requestToken && waitingForStart()) setText($("#waiting-status"), error.message);
  } finally {
    changingBots = false;
  }
}

addBot.addEventListener("click", () => changeBot(true));
removeBot.addEventListener("click", () => changeBot(false));

startLan.addEventListener("click", () => startLanGame(startLan));

async function startLanGame(button) {
  const requestToken = token;
  roomRevision++;
  starting = true;
  button.disabled = true;
  try {
    const room = await post("/api/start", { token: requestToken });
    if (token === requestToken) {
      updateRoom(room);
      $("#arena-title").focus();
    }
  } catch (error) {
    if (token === requestToken) setText($(waitingForStart() ? "#waiting-status" : "#match-status"), error.message);
  } finally {
    starting = false;
    button.disabled = false;
  }
}

function leave(message = "") {
  closeProfile();
  if (peerSession) peerSession.close();
  else if (token) post("/api/leave", { token }).catch(() => {});
  token = null;
  roomId = null;
  lanRound = null;
  game = null;
  changeMode("setup");
  if (message) {
    openSetup(setupKind);
    showMessage(message);
  } else showMainMenu();
}
$("#leave-game").addEventListener("click", () => leave());
$("#leave-room").addEventListener("click", () => leave());

function readAim() {
  if (!aim) return null;
  const position = movement[myId - 1];
  if (!position) return null;
  const rect = canvas.getBoundingClientRect();
  const ratio = movementProgress(position, lastDrawTime);
  const visibleX = position.fromX + (position.x - position.fromX) * ratio;
  const visibleY = position.fromY + (position.y - position.fromY) * ratio;
  const x = (aim.x - rect.left) / rect.width * viewWidth + cameraX - visibleX;
  const y = (aim.y - rect.top) / rect.height * viewHeight + cameraY - visibleY;
  const length = Math.hypot(x, y);
  const deadZone = boostKey || boostPointer ? 0.43 : 0.25;
  return length < cellSize * deadZone ? null : [x / length, y / length];
}

function refreshAim(cancelSlide = false) {
  const previous = aimDirection;
  const next = readAim();
  const sharplyTurned = previous && next && previous[0] * next[0] + previous[1] * next[1] < 0.9;
  if (previous && (!next || (cancelSlide && sharplyTurned))) stopVisibleMovement();
  aimDirection = next;
  if (next) {
    const index = Math.round(Math.atan2(next[0], -next[1]) / (Math.PI / 4));
    lastFacing = Arena.steps[(index + Arena.steps.length) % Arena.steps.length];
  }
  if (cancelSlide) nextPoll = 0;
}

function releaseAim() {
  if (!aim) return;
  const pointerId = aim.id;
  stopVisibleMovement();
  aim = null;
  aimDirection = null;
  nextPoll = 0;
  if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}

function clearInput() {
  releaseAim();
  boostKey = false;
  boostPointer = false;
}

async function poll() {
  const requestToken = token;
  const revision = roomRevision;
  polling = true;
  try {
    const room = await post("/api/state", {
      token: requestToken, direction: aimDirection, boost: boostKey || boostPointer,
      round: lanRound, maskVersion: game.ownershipVersion
    });
    if (token === requestToken && revision === roomRevision) updateRoom(room);
  } catch (error) {
    if (token === requestToken && revision === roomRevision) leave(error.message);
  } finally {
    polling = false;
  }
}

window.addEventListener("keydown", event => {
  if (event.code === "Escape" && arenaPanel.classList.contains("is-expanded")) {
    arenaPanel.classList.remove("is-expanded");
    updateFullscreenButton();
  }
  const playing = game && !game.winner && (mode === "local" || (mode === "lan" && lanStarted));
  if (!playing || profileDialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === "Space") {
    event.preventDefault();
    boostKey = true;
    return;
  }
});
window.addEventListener("keyup", event => {
  if (event.code === "Space") boostKey = false;
});
window.addEventListener("blur", clearInput);

canvas.addEventListener("pointerdown", event => {
  if (!game || game.winner || (mode === "lan" && !lanStarted) || event.button !== 0 || aim) return;
  event.preventDefault();
  aim = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
  refreshAim(true);
});
canvas.addEventListener("pointermove", event => {
  if (aim?.id !== event.pointerId) return;
  event.preventDefault();
  if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
    releaseAim();
    return;
  }
  aim.x = event.clientX;
  aim.y = event.clientY;
  refreshAim(true);
});
function endAim(event) {
  if (aim?.id === event.pointerId) releaseAim();
}
window.addEventListener("pointerup", endAim, true);
window.addEventListener("pointercancel", endAim, true);
canvas.addEventListener("lostpointercapture", endAim);
canvas.addEventListener("dragstart", event => event.preventDefault());
canvas.addEventListener("wheel", event => {
  if (!game || game.winner || waitingForStart() || event.ctrlKey || !event.deltaY) return;
  event.preventDefault();
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
  targetZoomFactor = Math.max(minZoomFactor, Math.min(1, targetZoomFactor * Math.exp(-event.deltaY * units / 650)));
}, { passive: false });

boostControl.addEventListener("pointerdown", event => {
  boostControl.setPointerCapture(event.pointerId);
  boostPointer = true;
});
boostControl.addEventListener("lostpointercapture", () => { boostPointer = false; });

let lastDrawTime = 0;

function animate(now) {
  if (game && !waitingForStart()) resizeViewport(now);
  if (aim) refreshAim();
  if (mode === "local" && game.winner === null && now >= nextTick) {
    const player = game.players[myId - 1];
    player.input = aimDirection;
    player.inputBoost = boostKey || boostPointer;
    nextTick = Math.max(nextTick, now - Arena.tickMs * 2);
    while (nextTick <= now && game.winner === null) {
      Arena.advance(game, now - localStartedAt);
      if (!game.winner) {
        syncDeathEffects(now);
        updateMovement(nextTick);
      }
      nextTick += Arena.tickMs;
    }
    updateMatchInfo();
  }
  if (mode === "lan" && !polling && !starting && now >= nextPoll) {
    const interval = waitingForStart() || game.winner ? 140 : Arena.tickMs;
    nextPoll = Math.max(now, nextPoll + interval);
    poll();
  }
  if (game && !waitingForStart()) paintTerrain(now);
  const frame = now * runFps / 1000 % spriteFrames;
  if ((mode === "setup" || profileDialog.open) && !playerSetup.hidden && atlasReady) {
    const spriteKey = [selectedTint, reduceMotion.matches ? 0 : Math.floor(frame)].join();
    if (previousPortrait !== spriteKey) {
      portrait.clearRect(0, 0, 64, 64);
      drawJellySprite(portrait, selectedTint, "south", reduceMotion.matches ? "idle" : "run", frame, 32, 0, 64, now);
      previousPortrait = spriteKey;
    }
  }
  if (atlasReady && nextSprite < Arena.palette.length) spriteSheet(Arena.palette[nextSprite++]);
  if (game && !game.winner && !waitingForStart()) {
    drawMatch(game.players, now);
    lastDrawTime = now;
    foregroundVisible = true;
  } else if (foregroundVisible) {
    board.clearRect(0, 0, canvas.width, canvas.height);
    worldMap.classList.remove("is-following");
    worldMap.style.transform = "";
    cameraX = -1;
    cameraY = -1;
    updateZoneWarning(null);
    foregroundVisible = false;
  }
  if (game?.winner && celebrationStartedAt !== null) {
    board.clearRect(0, 0, canvas.width, canvas.height);
    const elapsed = now - celebrationStartedAt;
    if (!reduceMotion.matches && elapsed < 2400) drawFireworks(board, canvas.width, canvas.height, elapsed);
    else celebrationStartedAt = null;
  }
  if (fpsSince === null) fpsSince = now;
  else {
    fpsFrames++;
    const elapsed = now - fpsSince;
    if (elapsed >= 1000) {
      const reading = Math.round(fpsFrames * 1000 / elapsed) + " FPS";
      if (fpsDisplay.textContent !== reading) fpsDisplay.textContent = reading;
      fpsSince = now;
      fpsFrames = 0;
    }
  }
  requestAnimationFrame(animate);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearInput();
  fpsSince = null;
  fpsFrames = 0;
});
requestAnimationFrame(animate);

if (peerSession && inviteId) submitSetup();
