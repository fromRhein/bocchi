// 只暴露最小桌面能力，页面无法直接碰 Node
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bocchiDesktop", {
  isDesktop: true,
  version: process.env.npm_package_version || "0.4.0",
  openExternal: (url) => ipcRenderer.invoke("bocchi:open-external", url),
  getVersion: () => ipcRenderer.invoke("bocchi:version"),
  online: {
    connect: (options) => ipcRenderer.invoke("bocchi:online-connect", options),
    subscribe: (topic) => ipcRenderer.send("bocchi:online-subscribe", topic),
    publish: (topic, payload, retain) => ipcRenderer.send("bocchi:online-publish", { topic, payload, retain }),
    close: () => ipcRenderer.send("bocchi:online-close"),
    onStatus: (callback) => {
      ipcRenderer.on("bocchi:online-status", (_event, payload) => callback(payload));
    },
    onMessage: (callback) => {
      ipcRenderer.on("bocchi:online-message", (_event, payload) => callback(payload));
    },
  },
});