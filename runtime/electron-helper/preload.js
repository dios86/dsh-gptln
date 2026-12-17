/**
 * dsh-gptln preload 桥：向渲染端暴露窗口控制原语。
 *
 * 只做 IPC 转发，不持有状态。频道名必须与 main.js 逐字一致。
 * @module dsh-gptln/runtime/electron-helper/preload
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petBridge', {
  // 上报宠物包围盒（窗口内容区坐标）：主进程据此做光标命中判定（点击穿透）
  setBounds(x, y, width, height) {
    ipcRenderer.send('pet:set-bounds', { x, y, width, height });
  },
  // 光标进入/离开宠物本体：开启/关闭整窗点击穿透
  setInteractive(interactive) {
    ipcRenderer.send('pet:set-interactive', !!interactive);
  },
  // 渲染端正在用鼠标输入（拖拽/菜单/弹窗）：期间主进程绝不翻回穿透
  setInputBusy(busy) {
    ipcRenderer.send('pet:input-busy', !!busy);
  },
  // 拖拽窗口：mousedown 上报光标屏幕坐标，主进程据此移动窗口；mouseup 结束
  dragStart(sx, sy) {
    ipcRenderer.send('pet:drag-start', sx, sy);
  },
  dragEnd() {
    ipcRenderer.send('pet:drag-end');
  },
  // 文本输入拿 DOM 焦点时向主进程要系统键盘焦点（窗口是 showInactive 显示的）
  requestKeyboardFocus() {
    ipcRenderer.send('pet:request-keyboard-focus');
  },
  // 回到右下角出生点：主进程复位窗口位置
  moveToCorner() {
    ipcRenderer.send('pet:move-to-corner');
  },
  // 闲逛：主进程随机移动窗口
  wander(durationMs) {
    ipcRenderer.send('pet:wander', durationMs);
  },
  // 瞬步：主进程瞬间移动窗口到新位置（无插值，配合残影特效）
  blink() {
    ipcRenderer.send('pet:blink');
  },
  // 取消闲逛移动
  cancelMove() {
    ipcRenderer.send('pet:cancel-move');
  },
  // 闲逛移动结束回调
  onMoveDone(cb) {
    ipcRenderer.on('pet:moved', () => cb());
  },
});
