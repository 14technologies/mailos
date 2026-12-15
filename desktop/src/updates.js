// App updates. Changes to MailOS itself arrive without any update: the app shows the live server.
// Updates of the app are announced in apps.json on the MailOS website:
//   { "desktop": { "version": "1.1.0", "minimum": "1.0.0", "notes": "…", "downloads": { … } } }
// - Windows (installed version) and Linux AppImage/deb/rpm download the new version in the background
//   and install it on restart, from the feed in /updates/ (electron-updater).
// - macOS and the portable Windows app cannot replace themselves until the app is code-signed, so they
//   get a notification that opens the right download directly.
// - Below "minimum" the update is required: the app shows an update window instead of the mailbox.
// Sign-in, settings and the server address live in the app's data folder, which updates never touch,
// so people stay signed in.
"use strict";

const { app, BrowserWindow, Notification, dialog, ipcMain, nativeImage, session, shell } = require("electron");
const path = require("node:path");

const SITE = "https://14technologies.github.io/mailos";
// MAILOS_UPDATES_MANIFEST points a test build at another apps.json.
const MANIFEST_URL = process.env.MAILOS_UPDATES_MANIFEST || `${SITE}/apps.json`;
const FEED_URL = `${SITE}/updates/`;

let hooks = { readSettings: () => ({}), saveSettings: () => {}, onRequired: () => {}, onState: () => {} };
let autoUpdater = null;
let state = { status: "idle", version: null, required: false, progress: 0 };
let requiredWindow = null;
let manifest = null;

const icon = () => nativeImage.createFromPath(path.join(__dirname, "assets", "tray-large.png"));
const parts = (version) => String(version || "0").replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
function newer(a, b) {
	const [x, y] = [parts(a), parts(b)];
	for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
	return false;
}

/** Whether this copy can download and install its own updates. */
function canSelfUpdate() {
	if (!app.isPackaged) return false;
	if (process.platform === "win32") return !process.env.PORTABLE_EXECUTABLE_DIR;
	if (process.platform === "linux") return true; // AppImage replaces itself; deb and rpm install through the system's password prompt.
	return macDeveloperSigned(); // macOS replaces an app only when it carries a Developer ID signature.
}

let macSigned = null;
function macDeveloperSigned() {
	if (process.platform !== "darwin") return false;
	if (macSigned === null) {
		const bundle = path.resolve(path.dirname(process.execPath), "..", "..");
		// codesign prints the signature details on stderr.
		const result = require("node:child_process").spawnSync("codesign", ["-dv", "--verbose=2", bundle], { encoding: "utf8" });
		macSigned = /Authority=Developer ID Application/.test(`${result.stdout || ""}${result.stderr || ""}`);
	}
	return macSigned;
}

/** The direct download for this computer, for copies that cannot install updates themselves. */
function downloadUrl() {
	const downloads = manifest?.desktop?.downloads || {};
	if (process.platform === "darwin") return downloads.mac;
	if (process.platform === "win32") return process.env.PORTABLE_EXECUTABLE_DIR ? downloads.windowsPortable : downloads.windows;
	if (process.env.APPIMAGE) return process.arch === "arm64" ? downloads.linuxAppImageArm64 : downloads.linuxAppImage;
	return manifest?.page || `${SITE}/#apps`;
}

function setState(patch) {
	state = { ...state, ...patch };
	hooks.onState(state);
	requiredWindow?.webContents.send("mailos:update-state", publicState());
}

function publicState() {
	return { ...state, current: app.getVersion(), canSelfUpdate: canSelfUpdate(), notes: manifest?.desktop?.notes || "", platform: process.platform };
}

function loadUpdater() {
	if (autoUpdater || !canSelfUpdate()) return autoUpdater;
	({ autoUpdater } = require("electron-updater"));
	autoUpdater.setFeedURL({ provider: "generic", url: FEED_URL });
	autoUpdater.autoDownload = false;
	autoUpdater.autoInstallOnAppQuit = true;
	autoUpdater.on("download-progress", (info) => setState({ status: "downloading", progress: Math.round(info.percent || 0) }));
	autoUpdater.on("update-downloaded", (info) => {
		setState({ status: "ready", version: info.version, progress: 100 });
		if (state.required) {
			// Required: install straight away and reopen, still signed in.
			setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500);
		} else if (Notification.isSupported()) {
			const notice = new Notification({ title: `MailOS ${info.version} is ready`, body: "Click to restart MailOS and finish the update. It also installs the next time you quit.", icon: icon() });
			notice.on("click", () => install());
			notice.show();
		}
	});
	autoUpdater.on("error", (error) => {
		setState({ status: "error", error: String(error?.message || error) });
	});
	return autoUpdater;
}

async function fetchManifest() {
	const response = await session.defaultSession.fetch(`${MANIFEST_URL}?t=${Date.now()}`, { headers: { Accept: "application/json" }, cache: "no-store" });
	if (!response.ok) throw new Error(`apps.json ${response.status}`);
	manifest = await response.json();
	return manifest;
}

/** Restart into the downloaded update. */
function install() {
	if (state.status === "ready" && autoUpdater) autoUpdater.quitAndInstall(true, true);
}

async function startDownload() {
	const updater = loadUpdater();
	if (!updater) {
		shell.openExternal(downloadUrl());
		return;
	}
	setState({ status: "downloading", progress: 0, error: null });
	try {
		const result = await updater.checkForUpdates();
		if (!result?.updateInfo || !newer(result.updateInfo.version, app.getVersion())) {
			setState({ status: "error", error: "The update is not ready on the download server yet. Try again in a few minutes." });
			return;
		}
		await updater.downloadUpdate();
	} catch (error) {
		setState({ status: "error", error: String(error?.message || error) });
	}
}

function openRequiredWindow() {
	if (requiredWindow) return requiredWindow.focus();
	requiredWindow = new BrowserWindow({
		width: 480,
		height: 560,
		resizable: false,
		maximizable: false,
		minimizable: true,
		title: "Update MailOS",
		icon: icon(),
		autoHideMenuBar: true,
		backgroundColor: "#ffffff",
		webPreferences: { preload: path.join(__dirname, "update-preload.js"), contextIsolation: true, sandbox: true },
	});
	requiredWindow.loadFile(path.join(__dirname, "update.html"));
	requiredWindow.on("closed", () => {
		requiredWindow = null;
		if (state.required && state.status !== "ready") app.quit();
	});
}

ipcMain.handle("mailos:update-state", () => publicState());
ipcMain.handle("mailos:update-start", () => startDownload());
ipcMain.handle("mailos:update-open-download", () => shell.openExternal(downloadUrl()));

/**
 * Checks apps.json. Required update → update window (the mailbox stays closed until updated).
 * Optional update → downloads in the background (or a notification with the download link).
 */
async function check({ fromUser = false } = {}) {
	try {
		const info = (await fetchManifest()).desktop;
		if (!info?.version) throw new Error("no desktop entry");
		const current = app.getVersion();
		if (info.minimum && newer(info.minimum, current)) {
			setState({ required: true, version: info.version });
			hooks.onRequired();
			openRequiredWindow();
			if (canSelfUpdate()) startDownload();
			return;
		}
		if (!newer(info.version, current)) {
			if (fromUser) dialog.showMessageBox({ type: "info", message: "MailOS is up to date", detail: `Version ${current}.` });
			return;
		}
		setState({ version: info.version });
		if (canSelfUpdate()) {
			if (fromUser) {
				dialog.showMessageBox({ type: "info", message: `Downloading MailOS ${info.version}`, detail: "MailOS will tell you when it is ready. You stay signed in." });
			}
			if (state.status !== "downloading" && state.status !== "ready") startDownload();
			else if (fromUser && state.status === "ready") install();
			return;
		}
		// Copies that cannot install updates themselves: say so once per version, or straight away when asked.
		if (!fromUser && hooks.readSettings().updateNotified === info.version) return;
		hooks.saveSettings({ updateNotified: info.version });
		const detail = `${info.notes ? `${info.notes}\n\n` : ""}Download it and install it over this one: your sign-in and settings are kept.`;
		if (fromUser) {
			const { response } = await dialog.showMessageBox({ type: "info", message: `MailOS ${info.version} is available`, detail, buttons: ["Download", "Later"], defaultId: 0 });
			if (response === 0) shell.openExternal(downloadUrl());
		} else if (Notification.isSupported()) {
			const notice = new Notification({ title: `MailOS ${info.version} is available`, body: "Click to download it. You stay signed in.", icon: icon() });
			notice.on("click", () => shell.openExternal(downloadUrl()));
			notice.show();
		}
	} catch (error) {
		if (fromUser) dialog.showMessageBox({ type: "warning", message: "Could not check for updates", detail: "Check your internet connection and try again." });
	}
}

function init(options) {
	hooks = { ...hooks, ...options };
}

module.exports = { init, check, install, getState: () => state, getRequiredWindow: () => requiredWindow, newer };
