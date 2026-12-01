// 화면(렌더러)에서 쓸 수 있는 기능만 골라서 window.listup 으로 열어 줌
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('listup', {
  list: () => ipcRenderer.invoke('notes:list'),
  get: (id) => ipcRenderer.invoke('notes:get', id),
  create: () => ipcRenderer.invoke('notes:create'),
  update: (id, patch) => ipcRenderer.invoke('notes:update', id, patch),
  remove: (id) => ipcRenderer.invoke('notes:delete', id),

  openSticky: (id) => ipcRenderer.invoke('sticky:open', id),
  closeSticky: (id) => ipcRenderer.invoke('sticky:close', id),
  setOnTop: (id, onTop) => ipcRenderer.invoke('sticky:setOnTop', id, onTop),
  // 스티커 제목 칸 끌기 — 자주 불리므로 답을 기다리지 않는 send
  moveStickyStart: () => ipcRenderer.send('sticky:moveStart'),
  moveSticky: () => ipcRenderer.send('sticky:move'),
  moveStickyEnd: () => ipcRenderer.send('sticky:moveEnd'),
  focusInMain: (id) => ipcRenderer.invoke('main:focusNote', id),

  saveImage: (bytes, ext) => ipcRenderer.invoke('image:save', bytes, ext),
  pickImages: () => ipcRenderer.invoke('image:pick'),

  onCreated: on('note:created'),
  onUpdated: on('note:updated'),
  onDeleted: on('note:deleted'),
  onSelect: on('main:selectNote'),
});
