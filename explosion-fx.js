"use strict";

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
