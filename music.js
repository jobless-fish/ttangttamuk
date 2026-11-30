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

  function create(toggle) {
    let enabled = true;
    try { enabled = localStorage.getItem(preference) !== "off"; } catch { /* Storage is optional. */ }
    let active = false;
    let context;
    let buffer;
    let loading = false;
    let track;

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
      if (!enabled || !event.isTrusted) return;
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
