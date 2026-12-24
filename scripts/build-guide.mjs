// Turns docs/user-guide.md and docs/handbook.md into the website's guide pages:
//   site/guide/index.html and site/guide/admin/index.html
// Run it after changing either document: node scripts/build-guide.mjs
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

const root = fileURLToPath(new URL("..", import.meta.url));
const REPO = "https://github.com/14technologies/mailos/blob/main/";
const PAGES = [
	{ source: "user-guide.md", out: "site/guide", up: "../", other: ["admin/", "Admin handbook"], label: "User guide", description: "How to read, write and find email in MailOS, and how to use its calendar, contacts, campaigns and Drive." },
	{ source: "handbook.md", out: "site/guide/admin", up: "../../", other: ["../", "User guide"], label: "Admin handbook", description: "How to set up MailOS on your own domain, add your team, send campaigns and keep it running." },
];

const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-");
const problems = [];

function render(page) {
	const markdown = readFileSync(join(root, "docs", page.source), "utf8").replaceAll("\r\n", "\n");
	let html = micromark(markdown, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: false });
	const headings = [];
	const seen = new Map();
	html = html.replace(/<h([1-4])>(.*?)<\/h\1>/g, (_, level, text) => {
		const base = slug(text);
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		const id = count ? `${base}-${count}` : base;
		headings.push({ level: Number(level), id, text: text.replace(/<[^>]+>/g, "") });
		return level === "1" ? `<h1>${text}</h1>` : `<h${level} id="${id}"><a class="anchor" href="#${id}">${text}</a></h${level}>`;
	});
	const ids = new Set(headings.map((heading) => heading.id));
	html = html.replace(/href="([^"]+)"/g, (match, href) => {
		if (href.startsWith("#")) {
			if (!ids.has(decodeURIComponent(href.slice(1)))) problems.push(`${page.source}: no heading for ${href}`);
			return match;
		}
		if (/^(https?:|mailto:)/.test(href)) return `${match} rel="noopener"`;
		const [path, hash] = href.split("#");
		const anchor = hash ? `#${hash}` : "";
		if (path === "user-guide.md") return `href="../${anchor}"`;
		if (path === "handbook.md") return `href="admin/${anchor}"`;
		const file = posix.normalize(posix.join("docs", path));
		if (!existsSync(join(root, file))) problems.push(`${page.source}: ${href} does not exist`);
		return `href="${REPO}${file}${anchor}" rel="noopener"`;
	});
	const images = `${page.up}guide/images/`;
	html = html.replace(/<p><img src="([^"]+)" alt="([^"]*)" ?\/?><\/p>/g, (_, src, alt) => {
		const file = join(root, "docs", src);
		const name = posix.basename(src);
		let size = "";
		if (existsSync(file)) {
			const data = readFileSync(file);
			size = ` width="${data.readUInt32BE(16)}" height="${data.readUInt32BE(20)}"`;
			mkdirSync(join(root, "site/guide/images"), { recursive: true });
			copyFileSync(file, join(root, "site/guide/images", name));
		} else problems.push(`${page.source}: picture ${src} does not exist`);
		return `<figure><img src="${images}${name}" alt="${alt}"${size} loading="lazy"><figcaption>${alt}</figcaption></figure>`;
	});
	html = html.replaceAll("<table>", '<div class="table"><table>').replaceAll("</table>", "</table></div>");
	html = html.replace(/<td>([^<]{1,12})<\/td>/g, '<td class="n">$1</td>');
	const toc = headings.filter((heading) => heading.level === 2).map((heading) => `<li><a href="#${heading.id}">${heading.text}</a></li>`).join("");
	return { html, toc, title: headings[0].text };
}

function layout(page, { html, toc, title }) {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${page.description}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${page.description}">
<meta property="og:image" content="https://14technologies.github.io/mailos/assets/og.png">
<link rel="canonical" href="https://14technologies.github.io/mailos/${page.out.replace("site/", "")}/">
<link rel="icon" href="${page.up}assets/logo-64.png" type="image/png">
<link rel="stylesheet" href="${page.up}assets/guide.css">
</head>
<body>
<a class="skip" href="#content">Skip to the guide</a>
<header class="top"><div>
  <a class="brand" href="${page.up}"><img src="${page.up}assets/logo-64.png" alt="" width="28" height="28">MailOS</a>
  <nav aria-label="Guides"><a href="./" aria-current="page">${page.label}</a><a href="${page.other[0]}">${page.other[1]}</a></nav>
</div></header>
<div class="page">
  <nav class="toc" aria-label="On this page"><details open><summary>On this page</summary><ol>${toc}</ol></details></nav>
  <main id="content">
${html}
  </main>
</div>
<footer><p>MailOS by <a href="https://14technologies.com/products/mailos/">14 Technologies</a>. Something unclear or wrong? <a href="https://github.com/14technologies/mailos/issues">Tell us on GitHub</a>.</p></footer>
<script>
const box = document.querySelector(".toc details"), narrow = matchMedia("(max-width: 899px)");
const fit = () => { box.open = !narrow.matches; };
fit(); narrow.addEventListener("change", fit);
box.addEventListener("click", (event) => { if (narrow.matches && event.target.closest("a")) box.open = false; });
const links = new Map([...document.querySelectorAll(".toc a")].map((link) => [link.hash.slice(1), link]));
const sections = [...document.querySelectorAll("main h2")];
const mark = () => {
  const current = sections.filter((heading) => heading.getBoundingClientRect().top < 120).at(-1);
  for (const [id, link] of links) id === current?.id ? link.setAttribute("aria-current", "true") : link.removeAttribute("aria-current");
};
addEventListener("scroll", mark, { passive: true }); mark();
</script>
</body>
</html>
`;
}

for (const page of PAGES) {
	const directory = join(root, page.out);
	mkdirSync(directory, { recursive: true });
	writeFileSync(join(directory, "index.html"), layout(page, render(page)));
	console.log(`${page.out}/index.html`);
}
if (problems.length) {
	console.error(problems.join("\n"));
	process.exitCode = 1;
}
