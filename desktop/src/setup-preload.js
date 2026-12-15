"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("mailos", { connect: (server) => ipcRenderer.invoke("mailos:connect", server) });
