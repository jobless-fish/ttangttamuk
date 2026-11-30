"use strict";

const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { join } = require("node:path");

const root = join(__dirname, "..");
const target = join(root, "dist", "pages");
const files = [
  "arena.js", "peer-room.js", "explosion-fx.js", "music.js", "app.js", "style.css",
  "assets/MulmaruMono.woff2", "assets/LICENSE-Mulmaru.txt",
  "assets/peerjs-1.5.5.min.js", "assets/LICENSE-PeerJS.txt",
  "assets/LICENSE-ExplosionFXFree.txt", "assets/pixel-button.png",
  "assets/teal-spritesheet_8dir.png", "assets/background.jpg", "assets/bgm-loop.mp3"
];
mkdirSync(join(target, "assets"), { recursive: true });
for (const file of files) copyFileSync(join(root, file), join(target, file));

const page = readFileSync(join(root, "index.html"), "utf8");
const tag = '<body data-scene="setup">';
if (!page.includes(tag)) throw new Error("The Pages build could not enable browser-hosted multiplayer.");
const peerScript = '  <script defer src="peer-room.js"></script>';
if (!page.includes(peerScript)) throw new Error("The Pages build could not locate the multiplayer script.");
const staticPage = page.replace(tag, '<body data-scene="setup" data-static-host>')
  .replace(peerScript, '  <script defer src="assets/peerjs-1.5.5.min.js"></script>\n' + peerScript)
  .replace(/"(arena\.js|peer-room\.js|explosion-fx\.js|music\.js|app\.js|style\.css)"/g, (attribute, file) => {
    const version = createHash("sha256").update(readFileSync(join(target, file))).digest("hex").slice(0, 12);
    return '"' + file + '?v=' + version + '"';
  });
writeFileSync(join(target, "index.html"), staticPage);
console.log("Static game exported to dist/pages");
