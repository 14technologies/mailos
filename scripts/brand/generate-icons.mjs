// Builds every MailOS icon from one drawing: a swept tail fin over a short wing, pointing right
// (mail on its way). Black and white only. Run with `node scripts/brand/generate-icons.mjs` after
// changing the geometry.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sharp = createRequire(join(root, "package.json"))("sharp");

export const BRAND = {
	ink: "#111111",
	paper: "#FFFFFF",
	tile: "#111111",
};

// The mark is drawn on its own grid (fin about 290 wide) and placed on the 512 icon grid by `place`.
// Fin: flat top with a soft corner, a trailing edge that sweeps down into a sharp point, a flat base.
// Wing: a thin blade under the fin, parallel to its base, narrowing to a point at the lower left.
const FIN = [["M", 222, 236], ["H", 272], ["C", 302, 236, 320, 252, 340, 282], ["C", 382, 346, 432, 396, 513, 410], ["H", 342], ["C", 332, 410, 325, 405, 320, 398], ["Z"]];
const WING = [["M", 300, 424], ["H", 436], ["L", 268, 498], ["L", 290, 432], ["C", 292, 427, 295, 424, 300, 424], ["Z"]];
// Optical centre of the mark (a little left of the box centre, where the fin carries its weight).
const CENTRE = [362, 367];

const fmt = (v) => +v.toFixed(2);

/** Path data for a shape list, scaled about the mark's centre onto a 512 grid (then by `scale`). */
function pathData(shape, scale = 1, dx = 0, dy = 0) {
	const k = 1.08 * scale;
	const X = (v) => fmt((v - CENTRE[0]) * k + 256 * scale + dx);
	const Y = (v) => fmt((v - CENTRE[1]) * k + 256 * scale + dy);
	return shape.map(([cmd, ...v]) => {
		if (cmd === "H") return `H${X(v[0])}`;
		if (cmd === "Z") return "Z";
		const pts = [];
		for (let i = 0; i < v.length; i += 2) pts.push(`${X(v[i])} ${Y(v[i + 1])}`);
		return cmd + pts.join(" ");
	}).join(" ");
}

/** The mark as filled paths: [{ key, d }]. */
function parts(scale = 1, dx = 0, dy = 0) {
	return [{ key: "fin", d: pathData(FIN, scale, dx, dy) }, { key: "wing", d: pathData(WING, scale, dx, dy) }];
}

/** The glyph alone, in one colour, scaled about the 512 grid. */
function glyph({ color = BRAND.paper, scale = 1, dx = 0, dy = 0 } = {}) {
	return parts(scale, dx, dy).map((part) => `<path d="${part.d}" fill="${color}"/>`).join("");
}

/** App tile with rounded corners (web, favicon, marketing): white mark on black. */
export const tileSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="116" fill="${BRAND.tile}"/>${glyph()}</svg>`;
/** Full-bleed square for maskable/adaptive icons: the platform supplies the shape. */
const bleedSvg = (glyphScale) => {
	const s = glyphScale, d = 256 * (1 - s);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${BRAND.tile}"/>${glyph({ scale: s, dx: d, dy: d })}</svg>`;
};
const backgroundSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${BRAND.tile}"/></svg>`;
// Android adaptive foreground: 108dp canvas, keep the glyph inside the 66dp safe circle.
const foregroundSvg = () => {
	const s = 0.6, d = 256 * (1 - s);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${glyph({ scale: s, dx: d, dy: d })}</svg>`;
};
/** One-colour glyph for monochrome uses (Android themed icon, notification, print). */
export const markSvg = (color = "currentColor") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${glyph({ color })}</svg>`;

const png = (svg, size) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

/** A .ico holding PNG images (supported by every current browser and Windows). */
function ico(images) {
	const header = Buffer.alloc(6 + 16 * images.length);
	header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
	let offset = header.length;
	images.forEach(({ size, data }, i) => {
		const o = 6 + 16 * i;
		header.writeUInt8(size >= 256 ? 0 : size, o); header.writeUInt8(size >= 256 ? 0 : size, o + 1);
		header.writeUInt16LE(1, o + 4); header.writeUInt16LE(32, o + 6);
		header.writeUInt32LE(data.length, o + 8); header.writeUInt32LE(offset, o + 12);
		offset += data.length;
	});
	return Buffer.concat([header, ...images.map((image) => image.data)]);
}

function write(path, data) {
	const full = join(root, path);
	mkdirSync(dirname(full), { recursive: true });
	writeFileSync(full, data);
	console.log("wrote", path);
}

/** Filled Android vector paths in the mark's geometry, scaled onto a canvas of `size` units. */
function androidPaths(size, fill, { color = "#FFFFFFFF", names = false } = {}) {
	const scale = (fill * size) / 512, d = (size * (1 - fill)) / 2;
	const tag = (part) => `<path${names ? ` android:name="${part.key}"` : ""} android:pathData="${part.d}" android:fillColor="${color}" />`;
	const [fin, wing] = parts(scale, d, d);
	return { fin: tag(fin), wing: tag(wing), shift: fmt(-40 * scale) };
}

const vector = (size, dp, body, comment) => `<?xml version="1.0" encoding="utf-8"?>
<!-- ${comment}
     Generated by scripts/brand/generate-icons.mjs. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${dp}dp"
    android:height="${dp}dp"
    android:viewportWidth="${size}"
    android:viewportHeight="${size}">
${body}
</vector>
`;

// Themed icon (Android 13+): same safe-zone scale as the adaptive foreground.
function androidMonochrome() {
	const { fin, wing } = androidPaths(108, 0.6);
	return vector(108, 108, [fin, wing].map((line) => "    " + line).join("\n"), "Themed icon (Android 13+): the MailOS mark in one colour, tinted by the launcher.");
}

function androidNotificationIcon() {
	const { fin, wing } = androidPaths(24, 0.95);
	return vector(24, 24, [fin, wing].map((line) => "    " + line).join("\n"), "Status-bar icon for new-mail notifications: the MailOS mark in one colour (Android tints it).");
}

function androidSplash() {
	const { fin, wing, shift } = androidPaths(108, 0.5, { names: true });
	return {
		drawable: `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 12+ launch screen icon: the wing slides in under the fin.
     Generated by scripts/brand/generate-icons.mjs. -->
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt">
    <aapt:attr name="android:drawable">
        <vector
            android:width="108dp"
            android:height="108dp"
            android:viewportWidth="108"
            android:viewportHeight="108">
            ${fin}
            <group android:name="wingGroup">
                ${wing}
            </group>
        </vector>
    </aapt:attr>
    <target android:name="wingGroup" android:animation="@animator/mark_wing_slide" />
    <target android:name="wing" android:animation="@animator/mark_wing_fade" />
</animated-vector>
`,
		slide: `<?xml version="1.0" encoding="utf-8"?>
<!-- Launch animation: the wing slides in, 420 ms. Generated by scripts/brand/generate-icons.mjs. -->
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="translateX"
    android:duration="420"
    android:interpolator="@android:interpolator/decelerate_cubic"
    android:valueFrom="${shift}"
    android:valueTo="0"
    android:valueType="floatType" />
`,
		fade: `<?xml version="1.0" encoding="utf-8"?>
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="fillAlpha"
    android:duration="300"
    android:valueFrom="0"
    android:valueTo="1"
    android:valueType="floatType" />
`,
	};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	write("public/brand/mailos-icon.svg", tileSvg());
	write("public/brand/mailos-mark.svg", markSvg(BRAND.ink));
	write("public/brand/mailos-mark-white.svg", markSvg("#FFFFFF"));
	for (const size of [48, 96, 192, 512]) write(`public/icon-${size}.png`, await png(tileSvg(), size));
	write("public/icon-maskable-512.png", await png(bleedSvg(0.72), 512));
	write("public/apple-touch-icon.png", await png(bleedSvg(0.78), 180));
	write("public/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(tileSvg(), size) })))));
	const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
	for (const [name, factor] of Object.entries(densities)) {
		const adaptive = Math.round(108 * factor);
		write(`android/app/src/main/res/mipmap-${name}/ic_launcher_foreground.png`, await png(foregroundSvg(), adaptive));
		write(`android/app/src/main/res/mipmap-${name}/ic_launcher_background.png`, await png(backgroundSvg(), adaptive));
	}
	write("android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png", await png(tileSvg(), 192));
	write("android/app/src/main/res/drawable/ic_launcher_monochrome.xml", androidMonochrome());
	write("android/app/src/main/res/drawable/ic_stat_mail.xml", androidNotificationIcon());
	const splash = androidSplash();
	write("android/app/src/main/res/drawable/splash_mark_animated.xml", splash.drawable);
	write("android/app/src/main/res/animator/mark_wing_slide.xml", splash.slide);
	write("android/app/src/main/res/animator/mark_wing_fade.xml", splash.fade);
}
