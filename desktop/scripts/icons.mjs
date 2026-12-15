// Builds the desktop icons from the MailOS brand artwork in ../public/brand.
// Run with `npm run icons` after the brand changes; the results are committed.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../package.json", import.meta.url));
const sharp = require("sharp");
const brand = (name) => readFileSync(new URL(`../../public/brand/${name}`, import.meta.url));
const out = (name) => new URL(`../build/${name}`, import.meta.url);
const asset = (name) => new URL(`../src/assets/${name}`, import.meta.url);
mkdirSync(new URL("../build/", import.meta.url), { recursive: true });

const tile = brand("mailos-icon.svg");
const render = (svg, size) => sharp(svg, { density: 512 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

// Windows and Linux: the full rounded tile.
writeFileSync(out("icon.png"), await render(tile, 1024));
// macOS: Apple's grid leaves about 10% clear space around the tile.
const inner = await render(tile, 824);
writeFileSync(out("icon-mac.png"), await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
	.composite([{ input: inner, left: 100, top: 100 }]).png().toBuffer());
// Tray: the tile on Windows and Linux; a black mark on macOS, which tints "Template" images for light and dark menu bars.
for (const [size, suffix] of [[16, ""], [32, "@2x"]]) {
	writeFileSync(asset(`tray${suffix}.png`), await render(tile, size));
	writeFileSync(asset(`trayTemplate${suffix}.png`), await render(brand("mailos-mark.svg"), size));
}
writeFileSync(asset("tray-large.png"), await render(tile, 64));
console.log("desktop icons written");
// Windows taskbar overlay shown while there is unread mail.
writeFileSync(asset("badge.png"), await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#d93025" stroke="#fff" stroke-width="3"/></svg>')).resize(32, 32).png().toBuffer());
