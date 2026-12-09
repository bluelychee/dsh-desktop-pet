'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pet', {
  getSnapshot: () => ipcRenderer.invoke('state:get'),
  refresh: () => ipcRenderer.invoke('state:refresh'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  testConnection: (form) => ipcRenderer.invoke('settings:test', form),
  saveSettings: (form) => ipcRenderer.invoke('settings:save', form),
  openDsh: (sessionId) => ipcRenderer.invoke('app:open-dsh', sessionId),
  hide: () => ipcRenderer.invoke('app:hide'),
  quit: () => ipcRenderer.invoke('app:quit'),
  togglePin: () => ipcRenderer.invoke('window:toggle-pin'),
  focusWindow: () => ipcRenderer.invoke('window:focus'),
  log: (event, data) => ipcRenderer.send('app:renderer-log', { event, data }),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openLogFolder: () => ipcRenderer.send('app:open-log-folder'),
  setInteractiveRects: (rects) => ipcRenderer.send('window:interactive-rects', rects),
  dragStart: () => ipcRenderer.send('window:drag-start'),
  dragEnd: () => ipcRenderer.send('window:drag-end'),
  showContextMenu: () => ipcRenderer.send('app:context-menu'),
  onSnapshot: (listener) => {
    const handler = (_event, payload) => listener(payload)
    ipcRenderer.on('state:update', handler)
    return () => ipcRenderer.removeListener('state:update', handler)
  },
  onSettings: (listener) => {
    const handler = (_event, payload) => listener(payload)
    ipcRenderer.on('settings:update', handler)
    return () => ipcRenderer.removeListener('settings:update', handler)
  },
  onPin: (listener) => {
    const handler = (_event, payload) => listener(payload)
    ipcRenderer.on('pin:update', handler)
    return () => ipcRenderer.removeListener('pin:update', handler)
  },
  onOpenPanel: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('ui:open-panel', handler)
    return () => ipcRenderer.removeListener('ui:open-panel', handler)
  },
  onOpenSettings: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('ui:open-settings', handler)
    return () => ipcRenderer.removeListener('ui:open-settings', handler)
  },
})
