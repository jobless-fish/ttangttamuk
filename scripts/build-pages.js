"use strict";

const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const target = join(root, "dist", "pages");
const files = [
  "arena.js", "peer-room.js", "explosion-fx.js", "app.js", "style.css",
  "assets/MulmaruMono.woff2", "assets/LICENSE-Mulmaru.txt",
  "assets/LICENSE-ExplosionFXFree.txt", "assets/pixel-button.png",
  "assets/teal-spritesheet_8dir.png", "assets/background.jpg"
];
mkdirSync(join(target, "assets"), { recursive: true });
for (const file of files) copyFileSync(join(root, file), join(target, file));

const page = readFileSync(join(root, "index.html"), "utf8");
const tag = '<body data-scene="setup">';
if (!page.includes(tag)) throw new Error("The Pages build could not enable browser-hosted multiplayer.");
writeFileSync(join(target, "index.html"), page.replace(tag, '<body data-scene="setup" data-static-host>'));
console.log("Static game exported to dist/pages");
