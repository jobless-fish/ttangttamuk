"use strict";

const drawDeathBurst = (() => {
  const blood = ["#9e202d", "#ba263d", "#e64247", "#711c29"];
  const turn = Math.PI * 2;
  const tiles = Array.from({ length: 12 }, (_, i) => ({ x: (i % 4) * 16, y: 16 + Math.floor(i / 4) * 16 }));

  return function drawDeathBurst(ctx, x, y, size, age, seed, texture, column, row, still) {
    const progress = age / (still ? 240 : 660);
    if (progress < 0 || progress >= 1) return;
    const t = still ? .25 : progress;
    const speed = 1 - (1 - t) ** 2;
    const originY = y - size * .28;
    ctx.save();
    ctx.imageSmoothingEnabled = false;

    if (!still && t < .22) {
      ctx.globalAlpha = (1 - t / .22) * .62;
      ctx.strokeStyle = "#ff9e82";
      ctx.lineWidth = Math.max(2, size * .028);
      ctx.beginPath();
      ctx.arc(x, originY, size * (.17 + t * 2.2), 0, turn);
      ctx.stroke();
    }

    for (let i = 0; i < (still ? 10 : 34); i++) {
      const angle = i * 2.39996 + seed;
      const variation = ((i * 31 + seed * 7) % 79) / 79;
      const spread = size * (.32 + variation * .95) * speed;
      const dx = Math.cos(angle) * spread;
      const dy = Math.sin(angle) * spread + size * .36 * t * t;
      const dot = Math.max(2, size * (.027 + variation * .055) * (1 - t * .52));
      ctx.globalAlpha = 1 - progress ** 2;
      ctx.fillStyle = blood[i % blood.length];
      if (i % 5 === 0 && !still) {
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = dot * .68;
        ctx.beginPath();
        ctx.moveTo(x + dx * .74, originY + dy * .74);
        ctx.lineTo(x + dx, originY + dy);
        ctx.stroke();
      }
      ctx.fillRect(Math.round(x + dx), Math.round(originY + dy), dot, dot);
    }

    ctx.globalAlpha = 1 - progress ** 2;
    for (const [i, tile] of tiles.entries()) {
      const dx = (tile.x - 24) / 64;
      const dy = (tile.y - 32) / 64;
      const angle = Math.atan2(dy, dx) + Math.sin(i * 3 + seed) * .52;
      const spread = size * speed * (.42 + (i % 5) * .075);
      const px = x + dx * size + Math.cos(angle) * spread;
      const py = originY + dy * size + Math.sin(angle) * spread + size * .45 * t * t;
      const chunk = size / 4 * (1 - t * .27);
      ctx.save();
      ctx.translate(px, py);
      if (!still) ctx.rotate(t * (i % 2 ? 4 : -4));
      if (texture) ctx.drawImage(texture, column * 64 + tile.x, row * 64 + tile.y, 16, 16, -chunk / 2, -chunk / 2, chunk, chunk);
      else {
        ctx.fillStyle = blood[i % blood.length];
        ctx.fillRect(-chunk * .25, -chunk * .25, chunk * .5, chunk * .5);
      }
      ctx.restore();
    }
    ctx.restore();
  };
})();

const drawFireworks = (() => {
  const bursts = [
    [.20, .28, 60, "#f6bc58"], [.77, .30, 260, "#9ce5d0"],
    [.51, .19, 560, "#ff9eac"], [.36, .45, 940, "#f5dd8f"],
    [.70, .51, 1240, "#b9b9fa"], [.52, .33, 1580, "#fff0bd"]
  ];
  return function drawFireworks(ctx, width, height, elapsed) {
    const spread = Math.min(width, height) * .14;
    for (const [x, y, delay, color] of bursts) {
      const t = (elapsed - delay) / 820;
      if (t < 0 || t >= 1) continue;
      const distance = 1 - (1 - t) ** 2;
      ctx.fillStyle = color;
      ctx.globalAlpha = 1 - t ** 2;
      for (let i = 0; i < 30; i++) {
        const angle = i * Math.PI / 15 + delay;
        const radius = spread * distance * (.58 + (i % 6) * .085);
        const px = width * x + Math.cos(angle) * radius;
        const py = height * y + Math.sin(angle) * radius + t * t * 34;
        const size = i % 3 ? 3 : 5;
        ctx.fillRect(px - size / 2, py - size / 2, size, size);
      }
    }
    ctx.globalAlpha = 1;
  };
})();

// Canvas adaptation of Binbun3D's CC0 VFXGroundExplosion_01.
const groundExplosion = (() => {
  const primary = "#ff5f1c";
  const secondary = "#f91e00";
  const turn = Math.PI * 2;
  const particles = (count, directionOffset) => Array.from({ length: count }, (_, i) => {
    const value = Math.sin((i + 1) * 73.49 + directionOffset) * 43758.5453;
    const variation = value - Math.floor(value);
    const angle = (i + variation * 0.8) * turn / count + directionOffset;
    return { x: Math.cos(angle), y: Math.sin(angle), variation };
  });
  const smoke = particles(32, 0.4);
  const shrapnel = particles(16, 0.1);
  const bits = particles(4, 0.85);

  function disk(ctx, x, y, radius, fill) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, turn);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  return function drawGroundExplosion(ctx, x, y, radius, progress, still) {
    const t = still ? 0.58 : progress;
    if (t < 0 || t >= 1) return;
    const out = 1 - (1 - t) ** 2;
    const fade = 1 - t;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(radius, radius);

    for (const puff of smoke) {
      const distance = out * (0.18 + puff.variation * 0.68);
      const px = puff.x * distance, py = puff.y * distance;
      const size = 0.09 + out * (0.10 + puff.variation * 0.12);
      ctx.globalAlpha = fade * Math.min(t * 7, 1) * (0.32 + puff.variation * 0.32);
      disk(ctx, px, py, size, puff.variation > 0.5 ? "#4b3537" : "#2d2431");
      disk(ctx, px - size * 0.16, py - size * 0.24, size * 0.7, "#795352");
    }

    if (!still) {
      for (let i = 0; i < 2; i++) {
        const age = t - i * 0.12;
        if (age < 0 || age >= 0.62) continue;
        const wave = age / 0.62;
        ctx.globalAlpha = (1 - wave) * (i ? 0.75 : 0.95);
        ctx.strokeStyle = i ? secondary : "#ffae62";
        ctx.lineWidth = (i ? 0.023 : 0.045) * (1 - wave * 0.55);
        ctx.beginPath();
        ctx.arc(0, 0, 0.1 + 0.91 * (1 - (1 - wave) ** 2), 0, turn);
        ctx.stroke();
      }
    }

    const core = 0.24 + out * 0.43;
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, core);
    glow.addColorStop(0, "#fff5bc");
    glow.addColorStop(0.32, "#ffbf55");
    glow.addColorStop(0.68, primary);
    glow.addColorStop(1, "#f91e0000");
    ctx.globalAlpha = still ? 0.28 : Math.max(0, 1 - t * 2.35);
    disk(ctx, 0, 0, core, glow);

    ctx.lineCap = "round";
    for (const spark of shrapnel) {
      const distance = out * (0.44 + 0.52 * spark.variation);
      const tail = Math.max(0, distance - (0.08 + spark.variation * 0.17) * fade);
      ctx.globalAlpha = fade * (0.68 + spark.variation * 0.32);
      ctx.strokeStyle = spark.variation > 0.5 ? "#ffde8a" : primary;
      ctx.lineWidth = 0.014 + 0.013 * spark.variation;
      ctx.beginPath();
      ctx.moveTo(spark.x * tail, spark.y * tail);
      ctx.lineTo(spark.x * distance, spark.y * distance);
      ctx.stroke();
    }
    for (const bit of bits) {
      const distance = out * (0.48 + bit.variation * 0.46);
      ctx.globalAlpha = fade;
      ctx.fillStyle = "#ffc271";
      ctx.fillRect(bit.x * distance, bit.y * distance, 0.024, 0.024);
    }
    ctx.restore();
  };
})();
