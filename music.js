"use strict";

const GameMusic = (() => {
  const preference = "ttang-background-music";
  const volume = .48;

  function softenLoopEdge(buffer) {
    const samples = Math.min(Math.floor(buffer.length / 2), Math.round(buffer.sampleRate * .006));
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const signal = buffer.getChannelData(channel);
      for (let i = 0; i < samples; i++) {
        const gain = Math.sin(i / samples * Math.PI / 2) ** 2;
        signal[i] *= gain;
        signal[signal.length - 1 - i] *= gain;
      }
    }
    return buffer;
  }

  function makeDeathSound(context) {
    const { sampleRate } = context;
    const buffer = context.createBuffer(1, Math.round(sampleRate * .28), sampleRate);
    const samples = buffer.getChannelData(0);
    let seed = 7529;
    let low = 0;
    for (let i = 0; i < samples.length; i++) {
      const t = i / sampleRate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      low += .28 * (noise - low);
      const thump = Math.sin(2 * Math.PI * (39 * t + 2.6 * (1 - Math.exp(-t * 33))));
      const crack = (noise - low) * Math.exp(-t * 36);
      const attack = Math.min(1, t / .003);
      const tail = Math.min(1, (samples.length - i - 1) / (sampleRate * .035));
      const impact = thump * .54 * Math.exp(-t * 17) + low * .64 * Math.exp(-t * 20) + crack * .18;
      samples[i] = impact * attack * tail * .84;
    }
    return buffer;
  }

  function create(toggle) {
    let enabled = true;
    try { enabled = localStorage.getItem(preference) !== "off"; } catch { /* Storage is optional. */ }
    let active = false;
    let context;
    let buffer;
    let loading = false;
    let track;
    let deathSound;
    let lastDeathSoundAt = -Infinity;

    function updateButton() {
      toggle.setAttribute("aria-pressed", String(enabled));
      toggle.querySelector("span").textContent = enabled ? "켜짐" : "꺼짐";
    }

    function fadeTrack(level) {
      const now = context.currentTime;
      track.gain.gain.cancelScheduledValues(now);
      track.gain.gain.setTargetAtTime(level, now, .024);
    }

    function reconcile() {
      const audible = active && enabled && !document.hidden;
      if (track) {
        fadeTrack(audible ? volume : 0);
        return;
      }
      if (!audible || context?.state !== "running") return;
      if (buffer) {
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = buffer;
        source.loop = true;
        gain.gain.value = 0;
        source.connect(gain);
        gain.connect(context.destination);
        source.onended = () => { source.disconnect(); gain.disconnect(); };
        track = { source, gain };
        source.start();
        fadeTrack(volume);
        return;
      }
      if (loading) return;
      loading = true;
      fetch("assets/bgm-loop.mp3")
        .then(response => {
          if (!response.ok) throw new Error("Music asset unavailable");
          return response.arrayBuffer();
        })
        .then(bytes => context.decodeAudioData(bytes))
        .then(decoded => {
          buffer = softenLoopEdge(decoded);
          toggle.removeAttribute("title");
          reconcile();
        })
        .catch(() => { toggle.title = "음악을 불러오지 못했습니다. 잠시 뒤 다시 켜 주세요."; })
        .finally(() => { loading = false; });
    }

    function unlock(event) {
      if (!event.isTrusted) return;
      try {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        if (!context) {
          context = new Audio();
          context.addEventListener("statechange", reconcile);
        }
        if (context.state === "running") reconcile();
        else context.resume().then(reconcile).catch(() => {});
      } catch { /* Gameplay continues if audio is unavailable. */ }
    }

    toggle.addEventListener("click", event => {
      enabled = !enabled;
      try { localStorage.setItem(preference, enabled ? "on" : "off"); } catch { /* Storage is optional. */ }
      updateButton();
      if (enabled) unlock(event);
      reconcile();
    });
    for (const type of ["pointerdown", "click", "keydown"]) document.addEventListener(type, unlock, true);
    document.addEventListener("visibilitychange", reconcile);
    updateButton();

    return {
      playDeath(level) {
        if (!active || document.hidden || context?.state !== "running" || context.currentTime - lastDeathSoundAt < .075) return;
        lastDeathSoundAt = context.currentTime;
        deathSound ??= makeDeathSound(context);
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = deathSound;
        gain.gain.value = level;
        source.connect(gain);
        gain.connect(context.destination);
        source.onended = () => { source.disconnect(); gain.disconnect(); };
        source.start();
      },
      setActive(value) {
        if (active === value) return;
        active = value;
        if (!active && track) {
          fadeTrack(0);
          track.source.stop(context.currentTime + .12);
          track = null;
        }
        reconcile();
      }
    };
  }

  return { create };
})();
