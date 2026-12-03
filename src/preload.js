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
  create: (opts) => ipcRenderer.invoke('notes:create', opts), // opts.parentId: 이 메모 안에 만들기
  organize: (id, patch) => ipcRenderer.invoke('notes:organize', id, patch), // 위치·순서·아이콘·즐겨찾기
  duplicate: (id) => ipcRenderer.invoke('notes:duplicate', id),
  update: (id, patch) => ipcRenderer.invoke('notes:update', id, patch),
  remove: (id) => ipcRenderer.invoke('notes:delete', id), // 휴지통으로

  trashList: () => ipcRenderer.invoke('trash:list'),
  trashRestore: (id) => ipcRenderer.invoke('trash:restore', id),
  trashPurge: (id) => ipcRenderer.invoke('trash:purge', id), // id 또는 'all'

  getTheme: () => ipcRenderer.invoke('theme:get'),
  setTheme: (theme) => ipcRenderer.invoke('theme:set', theme), // 'system' | 'light' | 'dark'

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
  onTrashChanged: on('trash:changed'), // 휴지통 메모 개수
  onThemeChanged: on('theme:changed'),
  onReminderFired: on('reminder:fired'), // 알림이 울린 메모 id
});
