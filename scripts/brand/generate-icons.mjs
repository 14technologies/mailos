// Builds every MailOS icon from one drawing: a soft, rounded envelope with a friendly face:
// two dot eyes and a smile. Run with `node scripts/brand/generate-icons.mjs` after changing the geometry.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sharp = createRequire(join(root, "package.json"))("sharp");

export const BRAND = {
	tileFrom: "#0F766E",
	tileTo: "#053F3B",
	body: "#FFFFFF",
	face: "#5EEAD4",
};

// Geometry on a 512 grid. Line weights follow a face, not a sign: a fine outline, dot eyes a little
// heavier than the line (so they read as pupils), and a wide, shallow smile with soft corners.
const BODY = { x0: 104, y0: 140, x1: 408, y1: 372, r: 76, stroke: 26 };
const EYES = { y: 226, left: 208, right: 304, size: 30 };
const SMILE = { from: [188, 282], c1: [218, 318], c2: [294, 318], to: [324, 282], stroke: 22 };

const fmt = (v) => +v.toFixed(2);

/** The mark as stroked paths: [{ key, d, width, role }], scaled about the 512 grid. */
function parts(scale = 1, dx = 0, dy = 0) {
	const X = (v) => fmt(v * scale + dx), Y = (v) => fmt(v * scale + dy), r = fmt(BODY.r * scale);
	const { x0, y0, x1, y1, r: k } = BODY;
	const body = `M${X(x0 + k)} ${Y(y0)} H${X(x1 - k)} A${r} ${r} 0 0 1 ${X(x1)} ${Y(y0 + k)} V${Y(y1 - k)} A${r} ${r} 0 0 1 ${X(x1 - k)} ${Y(y1)} H${X(x0 + k)} A${r} ${r} 0 0 1 ${X(x0)} ${Y(y1 - k)} V${Y(y0 + k)} A${r} ${r} 0 0 1 ${X(x0 + k)} ${Y(y0)} Z`;
	// A zero-length stroke with round caps draws a dot as wide as the stroke.
	const eyes = `M${X(EYES.left)} ${Y(EYES.y)} L${X(EYES.left + 0.01)} ${Y(EYES.y)} M${X(EYES.right)} ${Y(EYES.y)} L${X(EYES.right + 0.01)} ${Y(EYES.y)}`;
	const p = ([x, y]) => `${X(x)} ${Y(y)}`;
	const smile = `M${p(SMILE.from)} C${p(SMILE.c1)} ${p(SMILE.c2)} ${p(SMILE.to)}`;
	return [
		{ key: "body", d: body, width: fmt(BODY.stroke * scale), role: "body" },
		{ key: "eyes", d: eyes, width: fmt(EYES.size * scale), role: "face" },
		{ key: "smile", d: smile, width: fmt(SMILE.stroke * scale), role: "face" },
	];
}

/** The glyph alone, in the given colours, scaled about the 512 grid. */
function glyph({ body = BRAND.body, face = BRAND.face, scale = 1, dx = 0, dy = 0 } = {}) {
	return parts(scale, dx, dy).map((part) => `<path d="${part.d}" fill="none" stroke="${part.role === "body" ? body : face}" stroke-width="${part.width}" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
}

const gradient = `<defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BRAND.tileFrom}"/><stop offset="1" stop-color="${BRAND.tileTo}"/></linearGradient></defs>`;

/** App tile with rounded corners (web, favicon, marketing). */
export const tileSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${gradient}<rect width="512" height="512" rx="116" fill="url(#t)"/>${glyph()}</svg>`;
/** Full-bleed square for maskable/adaptive icons: the platform supplies the shape. */
const bleedSvg = (glyphScale) => {
	const s = glyphScale, d = 256 * (1 - s);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${gradient}<rect width="512" height="512" fill="url(#t)"/>${glyph({ scale: s, dx: d, dy: d })}</svg>`;
};
const backgroundSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${gradient}<rect width="512" height="512" fill="url(#t)"/></svg>`;
// Android adaptive foreground: 108dp canvas, keep the glyph inside the 66dp safe circle.
const foregroundSvg = () => {
	const s = 0.6, d = 256 * (1 - s);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${glyph({ scale: s, dx: d, dy: d })}</svg>`;
};
/** One-colour glyph for monochrome uses (Android themed icon, notification, print). */
export const markSvg = (color = "currentColor") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${glyph({ body: color, face: color })}</svg>`;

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

/** Stroked Android vector paths in the mark's geometry, scaled onto a canvas of `size` units. */
function androidPaths(size, fill, { bodyColor = "#FFFFFFFF", faceColor = "#FFFFFFFF", names = false } = {}) {
	const scale = (fill * size) / 512, d = (size * (1 - fill)) / 2;
	const tag = (part) => `<path${names ? ` android:name="${part.key}"` : ""} android:pathData="${part.d}" android:strokeColor="${part.role === "body" ? bodyColor : faceColor}" android:strokeWidth="${part.width}" android:strokeLineCap="round" android:strokeLineJoin="round" android:fillColor="#00000000" />`;
	const [body, ...face] = parts(scale, d, d);
	return { body: tag(body), face: face.map(tag), lift: fmt(24 * scale) };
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
	const { body, face } = androidPaths(108, 0.6);
	return vector(108, 108, [body, ...face].map((line) => "    " + line).join("\n"), "Themed icon (Android 13+): the MailOS mark in one colour, tinted by the launcher.");
}

function androidNotificationIcon() {
	const { body, face } = androidPaths(24, 0.9);
	return vector(24, 24, [body, ...face].map((line) => "    " + line).join("\n"), "Status-bar icon for new-mail notifications: the MailOS mark in one colour (Android tints it).");
}

function androidSplash() {
	const { body, face, lift } = androidPaths(108, 0.5, { faceColor: "#FF5EEAD4", names: true });
	return {
		drawable: `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 12+ launch screen icon: the face settles into the envelope and smiles.
     Generated by scripts/brand/generate-icons.mjs. -->
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt">
    <aapt:attr name="android:drawable">
        <vector
            android:width="108dp"
            android:height="108dp"
            android:viewportWidth="108"
            android:viewportHeight="108">
            ${body}
            <group android:name="face">
                ${face.join("\n                ")}
            </group>
        </vector>
    </aapt:attr>
    <target android:name="face" android:animation="@animator/mark_face_settle" />
    <target android:name="eyes" android:animation="@animator/mark_face_fade" />
    <target android:name="smile" android:animation="@animator/mark_face_fade" />
</animated-vector>
`,
		settle: `<?xml version="1.0" encoding="utf-8"?>
<!-- Launch animation: the face settles into place, 420 ms. Generated by scripts/brand/generate-icons.mjs. -->
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="translateY"
    android:duration="420"
    android:interpolator="@android:interpolator/decelerate_cubic"
    android:valueFrom="${lift}"
    android:valueTo="0"
    android:valueType="floatType" />
`,
		fade: `<?xml version="1.0" encoding="utf-8"?>
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="strokeAlpha"
    android:duration="260"
    android:valueFrom="0"
    android:valueTo="1"
    android:valueType="floatType" />
`,
	};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	write("public/brand/mailos-icon.svg", tileSvg());
	write("public/brand/mailos-mark.svg", markSvg("#0F766E"));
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
	write("android/app/src/main/res/animator/mark_face_settle.xml", splash.settle);
	write("android/app/src/main/res/animator/mark_face_fade.xml", splash.fade);
}
