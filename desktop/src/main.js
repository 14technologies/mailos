// MailOS for Windows, macOS and Linux.
// Like the Android app, this opens an existing MailOS server in its own window: mail, sign-in,
// calendar and files stay on that server. The app adds what a browser tab cannot: a tray icon with
// the unread count, staying open in the background so new-mail notifications keep arriving,
// starting at sign-in, links opening in the default browser, and update notices.
"use strict";

const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const APP_ID = "com.fourteen.mailos";
const DEFAULT_SERVER = "https://mail.14technologies.com";
const RELEASES_API = "https://api.github.com/repos/14technologies/mailos/releases?per_page=30";
const RELEASE_TAG_PREFIX = "apps-v";
const CHECK_EVERY_MS = 2 * 60 * 1000;
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;
const isMac = process.platform === "darwin";
const isLinux = process.platform === "linux";
const smokeArg = process.argv.find((arg) => arg.startsWith("--smoke-test"));
const captureDir = process.argv.find((arg) => arg.startsWith("--capture="))?.slice("--capture=".length);
const serverArg = process.argv.find((arg) => arg.startsWith("--server="))?.slice("--server=".length);

let mainWindow = null;
let setupWindow = null;
let tray = null;
let quitting = false;
let unread = 0;

// ---- Settings, kept as JSON in the app's own data folder ----

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
function readSettings() {
	try {
		return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
	} catch {
		return {};
	}
}
function saveSettings(patch) {
	const next = { ...readSettings(), ...patch };
	fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
	fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
	return next;
}

/** "mail.example.com" or a full link → "https://mail.example.com". Plain HTTP only for this computer. */
function normalizeServer(input) {
	let text = String(input || "").trim();
	if (!text) throw new Error("Enter your MailOS address.");
	if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
	let url;
	try {
		url = new URL(text);
	} catch {
		throw new Error("That does not look like a web address.");
	}
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("Use an https:// address.");
	return url.origin;
}

const server = () => readSettings().server || null;
const sameServer = (target) => {
	try {
		return new URL(target).origin === server();
	} catch {
		return false;
	}
};

// ---- Windows ----

const asset = (name) => path.join(__dirname, "assets", name);
const appIcon = () => nativeImage.createFromPath(asset("tray-large.png"));

function openSetup(message) {
	if (setupWindow) {
		setupWindow.focus();
		return;
	}
	setupWindow = new BrowserWindow({
		width: 520,
		height: 620,
		resizable: false,
		maximizable: false,
		title: "MailOS",
		icon: appIcon(),
		backgroundColor: "#ffffff",
		autoHideMenuBar: true,
		webPreferences: { preload: path.join(__dirname, "setup-preload.js"), contextIsolation: true, sandbox: true },
	});
	setupWindow.loadFile(path.join(__dirname, "setup.html"), {
		query: { server: server() || DEFAULT_SERVER, message: message || "" },
	});
	setupWindow.on("closed", () => {
		setupWindow = null;
		if (!server() && !quitting) app.quit();
	});
}

ipcMain.handle("mailos:connect", async (_event, input) => {
	let origin;
	try {
		origin = normalizeServer(input);
	} catch (error) {
		return { ok: false, error: error.message };
	}
	// Ask the server for its web app manifest: every MailOS server publishes one.
	try {
		const response = await session.defaultSession.fetch(`${origin}/manifest.webmanifest`, { headers: { Accept: "application/manifest+json, application/json" } });
		const manifest = response.ok ? await response.json().catch(() => null) : null;
		if (!manifest || !manifest.start_url) return { ok: false, error: "No MailOS server answered at that address." };
	} catch {
		return { ok: false, error: "Could not reach that address. Check it and your internet connection." };
	}
	const changed = origin !== server();
	saveSettings({ server: origin, ...(changed ? { lastSeen: null } : {}) });
	if (mainWindow) {
		mainWindow.loadURL(`${origin}/inbox`);
		mainWindow.show();
	} else {
		openMain();
	}
	setupWindow?.close();
	refreshUnread();
	return { ok: true };
});

function openMain() {
	const settings = readSettings();
	const bounds = settings.bounds || { width: 1280, height: 820 };
	mainWindow = new BrowserWindow({
		...bounds,
		minWidth: 380,
		minHeight: 500,
		title: "MailOS",
		icon: appIcon(),
		show: false,
		backgroundColor: "#ffffff",
		autoHideMenuBar: true,
		webPreferences: {
			contextIsolation: true,
			sandbox: true,
			spellcheck: true,
			// Keep the page's live connection running while the window is hidden, so new mail is still announced.
			backgroundThrottling: false,
		},
	});
	if (settings.maximized) mainWindow.maximize();
	wireNavigation(mainWindow.webContents);
	mainWindow.once("ready-to-show", () => {
		if (!process.argv.includes("--hidden")) mainWindow.show();
	});
	mainWindow.on("focus", () => refreshUnread());
	const remember = () => {
		if (!mainWindow || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
		saveSettings(mainWindow.isMaximized() ? { maximized: true } : { maximized: false, bounds: mainWindow.getBounds() });
	};
	mainWindow.on("resized", remember);
	mainWindow.on("moved", remember);
	mainWindow.on("maximize", remember);
	mainWindow.on("unmaximize", remember);
	// Closing the window keeps MailOS running in the tray (or the Dock on macOS) so mail keeps arriving.
	mainWindow.on("close", (event) => {
		if (quitting) return;
		event.preventDefault();
		mainWindow.hide();
		if (!isMac && !readSettings().trayHintShown && Notification.isSupported()) {
			saveSettings({ trayHintShown: true });
			new Notification({ title: "MailOS is still running", body: "New mail will still show up. Use the MailOS icon near the clock to open or quit it.", icon: appIcon() }).show();
		}
	});
	mainWindow.on("closed", () => {
		mainWindow = null;
	});
	mainWindow.loadURL(`${server()}/inbox`);
}

function showMain(pathname) {
	if (!server()) return openSetup();
	if (!mainWindow) openMain();
	if (pathname) mainWindow.loadURL(`${server()}${pathname}`);
	if (mainWindow.isMinimized()) mainWindow.restore();
	mainWindow.show();
	mainWindow.focus();
}

/** Same-server pages stay in the app; everything else opens where it belongs (browser, mail or phone app). */
function wireNavigation(contents) {
	const openOutside = (target) => {
		if (/^(https?:|mailto:|tel:)/i.test(target)) shell.openExternal(target);
	};
	contents.on("will-navigate", (event, target) => {
		if (sameServer(target) || target.startsWith("file:")) return;
		event.preventDefault();
		openOutside(target);
	});
	contents.setWindowOpenHandler(({ url: target }) => {
		if (sameServer(target) || target === "about:blank" || target.startsWith("blob:")) {
			return { action: "allow", overrideBrowserWindowOptions: { icon: appIcon(), autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true } } };
		}
		openOutside(target);
		return { action: "deny" };
	});
	contents.on("did-create-window", (child) => wireNavigation(child.webContents));
	contents.on("did-fail-load", (_event, code, _description, failedUrl, isMainFrame) => {
		// -3 is a navigation the app cancelled itself.
		if (!isMainFrame || code === -3 || !sameServer(failedUrl)) return;
		contents.loadFile(path.join(__dirname, "offline.html"), { query: { retry: failedUrl } });
	});
}

// ---- Unread count for the tray, Dock and taskbar ----

async function refreshUnread() {
	const origin = server();
	if (!origin) return;
	try {
		const response = await session.defaultSession.fetch(`${origin}/api/messages?direction=inbound&status=received&read=unread&limit=100`, {
			headers: { Accept: "application/json" },
			credentials: "include",
		});
		if (!response.ok) return; // Signed out: leave the count as it was.
		const body = await response.json();
		setUnread(Array.isArray(body.messages) ? body.messages.length : 0);
	} catch {
		// Offline: try again on the next check.
	}
}

function setUnread(count) {
	unread = count;
	const label = count >= 100 ? "99+" : String(count);
	app.setBadgeCount(count);
	if (isMac) app.dock?.setBadge(count ? label : "");
	if (process.platform === "win32" && mainWindow) {
		mainWindow.setOverlayIcon(count ? nativeImage.createFromPath(asset("badge.png")) : null, count ? `${label} unread` : "");
	}
	if (tray) tray.setToolTip(count ? `MailOS: ${label} unread` : "MailOS");
	buildTrayMenu();
}

// ---- Tray and menus ----

function loginItemSupported() {
	return !isLinux && !process.env.PORTABLE_EXECUTABLE_DIR;
}

function buildTrayMenu() {
	if (!tray) return;
	const items = [
		{ label: unread ? `Open MailOS (${unread >= 100 ? "99+" : unread} unread)` : "Open MailOS", click: () => showMain() },
		{ label: "New email", click: () => showMain("/compose") },
		{ label: "Calendar", click: () => showMain("/calendar") },
		{ label: "Drive", click: () => showMain("/drive") },
		{ type: "separator" },
	];
	if (loginItemSupported()) {
		items.push({
			label: "Start MailOS when I sign in",
			type: "checkbox",
			checked: app.getLoginItemSettings().openAtLogin,
			click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--hidden"] }),
		});
	}
	items.push(
		{ label: "Change server…", click: () => openSetup() },
		{ label: "Check for updates", click: () => checkForUpdates(true) },
		{ type: "separator" },
		{ label: "Quit MailOS", click: () => quit() },
	);
	tray.setContextMenu(Menu.buildFromTemplate(items));
}

function createTray() {
	tray = new Tray(nativeImage.createFromPath(asset(isMac ? "trayTemplate.png" : "tray.png")));
	tray.setToolTip("MailOS");
	// Windows: click toggles the window. (macOS and most Linux desktops open the menu on click.)
	tray.on("click", () => {
		if (mainWindow?.isVisible() && mainWindow.isFocused()) mainWindow.hide();
		else showMain();
	});
	buildTrayMenu();
}

function buildAppMenu() {
	const go = (pathname) => () => showMain(pathname);
	const template = [
		...(isMac ? [{ role: "appMenu" }] : []),
		{
			label: "File",
			submenu: [
				{ label: "New email", accelerator: "CmdOrCtrl+N", click: go("/compose") },
				{ label: "Inbox", accelerator: "CmdOrCtrl+1", click: go("/inbox") },
				{ label: "Calendar", accelerator: "CmdOrCtrl+2", click: go("/calendar") },
				{ label: "Drive", accelerator: "CmdOrCtrl+3", click: go("/drive") },
				{ label: "Settings", accelerator: "CmdOrCtrl+,", click: go("/settings") },
				{ type: "separator" },
				{ label: "Change server…", click: () => openSetup() },
				{ type: "separator" },
				isMac ? { role: "close" } : { label: "Quit MailOS", accelerator: "Ctrl+Q", click: () => quit() },
			],
		},
		{ role: "editMenu" },
		{
			label: "View",
			submenu: [
				{ label: "Back", accelerator: isMac ? "Cmd+[" : "Alt+Left", click: () => mainWindow?.webContents.navigationHistory.goBack() },
				{ label: "Forward", accelerator: isMac ? "Cmd+]" : "Alt+Right", click: () => mainWindow?.webContents.navigationHistory.goForward() },
				{ role: "reload" },
				{ type: "separator" },
				{ role: "resetZoom" },
				{ role: "zoomIn" },
				{ role: "zoomOut" },
				{ type: "separator" },
				{ role: "togglefullscreen" },
				{ role: "toggleDevTools", visible: !app.isPackaged },
			],
		},
		{ role: "windowMenu" },
		{
			role: "help",
			submenu: [
				{ label: "MailOS website", click: () => shell.openExternal("https://14technologies.github.io/mailos/") },
				{ label: "Handbook", click: () => shell.openExternal("https://github.com/14technologies/mailos/blob/main/docs/handbook.md") },
				{ label: "Report a problem", click: () => shell.openExternal("https://github.com/14technologies/mailos/issues") },
				{ type: "separator" },
				{ label: "Check for updates", click: () => checkForUpdates(true) },
				{ label: `MailOS ${app.getVersion()}`, enabled: false },
			],
		},
	];
	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- Update notices (from GitHub Releases; the user downloads the new installer) ----

const versionParts = (version) => String(version).replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
function newer(a, b) {
	const [x, y] = [versionParts(a), versionParts(b)];
	for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
	return false;
}

async function checkForUpdates(fromUser = false) {
	try {
		const response = await session.defaultSession.fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } });
		const releases = response.ok ? await response.json() : [];
		const latest = releases.find((release) => !release.draft && !release.prerelease && release.tag_name?.startsWith(RELEASE_TAG_PREFIX));
		const version = latest?.tag_name.slice(RELEASE_TAG_PREFIX.length);
		if (latest && newer(version, app.getVersion())) {
			if (!fromUser && readSettings().updateNotified === version) return;
			saveSettings({ updateNotified: version });
			const open = () => shell.openExternal(latest.html_url);
			if (fromUser) {
				const { response: choice } = await dialog.showMessageBox({ type: "info", message: `MailOS ${version} is available`, detail: `You have ${app.getVersion()}.`, buttons: ["Download", "Later"], defaultId: 0 });
				if (choice === 0) open();
			} else if (Notification.isSupported()) {
				const notice = new Notification({ title: `MailOS ${version} is available`, body: "Click to download the new version.", icon: appIcon() });
				notice.on("click", open);
				notice.show();
			}
		} else if (fromUser) {
			dialog.showMessageBox({ type: "info", message: "MailOS is up to date", detail: `Version ${app.getVersion()}.` });
		}
	} catch {
		if (fromUser) dialog.showMessageBox({ type: "warning", message: "Could not check for updates", detail: "Check your internet connection and try again." });
	}
}

function quit() {
	quitting = true;
	app.quit();
}

// ---- Smoke test: `MailOS --smoke-test [--server=https://…]` loads the inbox and exits 0 when it works ----

function runSmokeTest() {
	const origin = normalizeServer(serverArg || server() || DEFAULT_SERVER);
	const window = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences: { contextIsolation: true, sandbox: true } });
	const fail = (reason) => {
		console.error(JSON.stringify({ ok: false, reason }));
		app.exit(1);
	};
	const timer = setTimeout(() => fail("timed out"), 60_000);
	window.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
		if (isMainFrame && code !== -3) fail(`${code} ${description}`);
	});
	let done = false;
	window.webContents.on("did-finish-load", async () => {
		if (done) return;
		done = true;
		clearTimeout(timer);
		// Give the page a moment to draw, then report what it shows.
		await new Promise((resolve) => setTimeout(resolve, 3000));
		const page = await window.webContents
			.executeJavaScript("({ title: document.title, url: location.href, text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160) })")
			.catch((error) => ({ title: "", error: String(error) }));
		console.log(JSON.stringify({ ok: Boolean(page.title), version: app.getVersion(), platform: process.platform, arch: process.arch, ...page }));
		if (captureDir) {
			fs.mkdirSync(captureDir, { recursive: true });
			fs.writeFileSync(path.join(captureDir, `${process.platform}-server.png`), (await window.webContents.capturePage()).toPNG());
			// The first-run window, as a new user sees it.
			const setup = new BrowserWindow({ show: false, width: 520, height: 620, webPreferences: { preload: path.join(__dirname, "setup-preload.js"), contextIsolation: true, sandbox: true } });
			await setup.loadFile(path.join(__dirname, "setup.html"), { query: { server: DEFAULT_SERVER, message: "" } });
			await new Promise((resolve) => setTimeout(resolve, 800));
			fs.writeFileSync(path.join(captureDir, `${process.platform}-setup.png`), (await setup.webContents.capturePage()).toPNG());
		}
		app.exit(page.title ? 0 : 1);
	});
	window.loadURL(`${origin}/inbox`);
}

// ---- Start ----

app.setAppUserModelId(APP_ID);
if (!smokeArg && !app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on("second-instance", () => showMain());
	app.on("before-quit", () => {
		quitting = true;
	});
	app.on("activate", () => showMain());
	app.on("window-all-closed", () => {
		// Stay in the tray / Dock: quitting happens from its menu.
	});

	app.whenReady().then(() => {
		if (smokeArg) return runSmokeTest();
		app.userAgentFallback = `${app.userAgentFallback} MailOSDesktop/${app.getVersion()}`;
		// Sites MailOS opens may ask for notifications (new mail), full screen and the clipboard; nothing else.
		session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
			const allowed = ["notifications", "fullscreen", "clipboard-sanitized-write", "clipboard-read"];
			callback(allowed.includes(permission) && sameServer(contents.getURL()));
		});
		session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => ["notifications", "fullscreen", "clipboard-sanitized-write"].includes(permission) && origin === server());
		if (serverArg) {
			try {
				saveSettings({ server: normalizeServer(serverArg) });
			} catch {
				/* the setup window explains */
			}
		}
		buildAppMenu();
		createTray();
		if (server()) openMain();
		else openSetup();
		refreshUnread();
		setInterval(refreshUnread, CHECK_EVERY_MS);
		setTimeout(() => checkForUpdates(false), 30_000);
		setInterval(() => checkForUpdates(false), UPDATE_EVERY_MS);
	});
}
