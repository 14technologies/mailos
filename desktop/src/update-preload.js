"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("mailosUpdate", {
	state: () => ipcRenderer.invoke("mailos:update-state"),
	start: () => ipcRenderer.invoke("mailos:update-start"),
	openDownload: () => ipcRenderer.invoke("mailos:update-open-download"),
	onState: (callback) => ipcRenderer.on("mailos:update-state", (_event, state) => callback(state)),
});
