'use strict';
/**
 * dsh-gptln 桌面 Helper 主进程：白龙娘独立透明置顶窗口。
 *
 * 对齐 dsh-pet（大肥鱼）的核心体验，但裁剪到白龙娘所需的最小集：
 *   - 一只宠物一个透明置顶小窗（frame:false / alwaysOnTop / skipTaskbar / 点击穿透）
 *   - 宿主存活探测：宿主退出 → kill(pid,0) 探测 ESRCH → 自己退，绝不残留僵尸窗口
 *   - 渲染端经 preload 暴露的 petBridge 上报命中盒，主进程据此翻转整窗点击穿透
 *   - 数据走 HTTP 直连宿主 webServer 路由（/dsh-gptln-7340/*），无需 bridge 管道
 *
 * 依赖宿主注入的环境变量：
 *   DSH_GPTLN_CONFIG_URL  = http://127.0.0.1:<port>/dsh-gptln-7340/config（含真实端口）
 *   DSH_GPTLN_HOST_PID    = 宿主进程 pid（用于存活探测）
 *   DSH_GPTLN_PET_SCALE   = 宠物缩放（可选，默认 1）
 *
 * @module dsh-gptln/runtime/electron-helper/main
 */
let electronApi;
try {
  electronApi = require('electron');
} catch (error) {
  process.stderr.write(
    '[dsh-gptln helper] 启动失败：本进程被以「纯 Node 模式」拉起（ELECTRON_RUN_AS_NODE=' +
      JSON.stringify(process.env.ELECTRON_RUN_AS_NODE ?? null) +
      '）。该变量必须在 spawn 前删除。原始错误：' +
      (error instanceof Error ? error.message.split('\n')[0] : String(error)) +
      '\n',
  );
  process.exit(3);
}

const { app, BrowserWindow, ipcMain, screen } = electronApi;
const path = require('node:path');

// ===== 应用标识（必须与 dsh-pet 不同，避免 userData 冲突）=====
const DESKTOP_APP_NAME = 'dsh-gptln-electron-helper';
app.setName(DESKTOP_APP_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId('com.dsh.gptln.helper');
}

// Windows 透明分层窗口拖拽黑边问题：轻量宠物动画改走软件合成（对齐 dsh-pet）
if (process.platform === 'win32') {
  app.disableHardwareAcceleration();
  if (process.env.DSH_GPTLN_GPU_SANDBOX !== '1') {
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
}

// ===== 宿主存活探测 =====
const HOST_PID = (() => {
  const n = Number(process.env.DSH_GPTLN_HOST_PID);
  return Number.isInteger(n) && n > 0 ? n : 0;
})();
const HOST_POLL_MS = 1000;
let hostGone = false;

function exitForDeadHost() {
  if (hostGone) return;
  hostGone = true;
  app.exit(0);
}

// 管道守卫：宿主退出后 stdout/stderr 读端消失，写会触发 EPIPE；吞掉避免未捕获异常弹框
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error) => {
    if (error && error.code === 'EPIPE') exitForDeadHost();
  });
}

// ===== 几何 =====
function deskGeometry() {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  let hull = { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity };
  const areas = displays.map((d) => {
    const b = d.workArea;
    hull.x = Math.min(hull.x, b.x);
    hull.y = Math.min(hull.y, b.y);
    hull.x2 = Math.max(hull.x2, b.x + b.width);
    hull.y2 = Math.max(hull.y2, b.y + b.height);
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  });
  if (!displays.length) {
    const b = primary.workArea;
    hull = { x: b.x, y: b.y, x2: b.x + b.width, y2: b.y + b.height };
  }
  return {
    hull: {
      x: hull.x,
      y: hull.y,
      width: hull.x2 - hull.x,
      height: hull.y2 - hull.y,
    },
    areas,
    primaryIndex: displays.findIndex((d) => d.id === primary.id),
  };
}

// ===== 白龙娘画布几何（与渲染端 renderer.js 的 PET_W/PET_H/MARGIN/TOP_MARGIN 一致）=====
const BASE_W = 180;
const BASE_H = 230;
const WND_MARGIN = Math.round(BASE_W * 0.6); // 左右/底部余量（气泡/菜单）
const WND_TOP_MARGIN = 220; // 顶部余量（容纳变身放大到 1.85 倍，头部不被裁切）
const PET_WINDOW_W = BASE_W + WND_MARGIN * 2; // 396
const PET_WINDOW_H = BASE_H + WND_TOP_MARGIN + WND_MARGIN; // 558

// ===== 窗口 =====
let petWindow = null;
let windowIgnore = false; // 默认整窗可交互（不穿透），保证点击/拖动/右键立即可用
let lastBounds = { x: 0, y: 0, width: 0, height: 0 };
let inputBusy = false; // 渲染端正在用鼠标（拖拽/菜单/弹窗）时不翻回穿透
let boundsReady = false; // 渲染端首帧上报包围盒后置真，兜底泵才开始翻转穿透
let dragState = null; // 拖拽锚点：{ sx, sy, wx, wy }（光标屏幕坐标 + 窗口屏幕坐标）
let moveAnim = null; // 闲逛移动动画：{ startX, startY, endX, endY, startTime, duration }

const SCALE = (() => {
  const s = Number(process.env.DSH_GPTLN_PET_SCALE);
  return Number.isFinite(s) && s > 0 ? s : 1;
})();

function setWindowIgnore(ignore) {
  if (windowIgnore === ignore) return;
  windowIgnore = ignore;
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.setIgnoreMouseEvents(ignore, { forward: true });
  }
}

function createPetWindow() {
  const geo = deskGeometry();
  const width = PET_WINDOW_W;
  const height = PET_WINDOW_H;

  const win = new BrowserWindow({
    x: geo.hull.x + geo.hull.width - width - 40,
    y: geo.hull.y + geo.hull.height - height - 20,
    width,
    height,
    show: false,
    useContentSize: true,
    enableLargerThanScreen: true,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      paintWhenInitiallyHidden: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setBackgroundThrottling(false);

  // 屏蔽 Electron 默认右键菜单（右键菜单由渲染端自绘）
  win.webContents.on('context-menu', (event) => event.preventDefault());

  // 转发渲染端 console 到 stderr（便于调试，宿主端日志会记录 [桌面] 前缀）
  win.webContents.on('console-message', (_e, _level, message) => {
    process.stderr.write('[renderer] ' + message + '\n');
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(SCALE);
  });

  setWindowIgnore(false); // 初始可交互，让渲染层 hit 命中层能收到 mouseenter/mousedown/contextmenu

  // 保持不在任务栏（show 后 shell 会重建按钮，紧跟一次 0ms 再摘一次）
  const keepOffTaskbar = () => {
    if (win.isDestroyed()) return;
    win.setSkipTaskbar(true);
  };
  win.on('show', keepOffTaskbar);

  win.once('ready-to-show', () => {
    keepOffTaskbar();
    win.showInactive();
  });

  // 兜底显示
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (!win.isDestroyed() && !win.isVisible()) win.showInactive();
    }, 400);
  });

  // 指针兜底泵：光标离开宠物本体时把透明余量区翻成穿透（避免气泡/菜单周围挡住下层应用点击）
  const stopPointerFallback = startPointerFallback(win);
  const stopDragPump = startDragPump(win);
  const stopMovePump = startMovePump(win);

  win.on('closed', () => {
    stopPointerFallback();
    stopDragPump();
    stopMovePump();
    petWindow = null;
  });

  // 关键：把宿主注入的 configUrl（含真实端口）经 query 传给渲染端。
  // 渲染端无法读 Node 环境变量，只能从 location.search 拿；DSH 每次重启端口会变，绝不能硬编码。
  const configUrl = process.env.DSH_GPTLN_CONFIG_URL || '';
  win.loadFile(path.join(__dirname, 'index.html'), { query: { configUrl } }).catch((error) => {
    console.error('[dsh-gptln-desktop-helper] page load failed:', error);
    win.destroy();
  });

  petWindow = win;
  return win;
}

// ===== IPC：渲染端上报命中盒 / 输入忙碌 / 键盘焦点 =====
function registerIpc() {
  // 渲染端上报宠物包围盒（窗口内容区坐标）：主进程据此决定光标是否命中宠物本体
  ipcMain.on('pet:set-bounds', (_e, b) => {
    if (!b) return;
    lastBounds = {
      x: Number(b.x) || 0,
      y: Number(b.y) || 0,
      width: Number(b.width) || 0,
      height: Number(b.height) || 0,
    };
    if (lastBounds.width > 0 && lastBounds.height > 0) boundsReady = true;
  });

  ipcMain.on('pet:set-interactive', (_e, interactive) => {
    setWindowIgnore(!interactive);
  });

  ipcMain.on('pet:input-busy', (_e, busy) => {
    inputBusy = !!busy;
    // busy 期间强制开启交互（不穿透），否则输入链会断
    if (inputBusy) setWindowIgnore(false);
  });

  // 拖拽窗口：渲染端 mousedown 时上报光标屏幕坐标，主进程据此移动窗口（宠物固定在窗口内）
  ipcMain.on('pet:drag-start', (_e, sx, sy) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    moveAnim = null; // 打断闲逛移动
    const b = petWindow.getBounds();
    dragState = { sx: Number(sx) || 0, sy: Number(sy) || 0, wx: b.x, wy: b.y };
    inputBusy = true; // 拖拽期间不翻穿透
    setWindowIgnore(false);
  });

  ipcMain.on('pet:drag-end', () => {
    dragState = null;
    inputBusy = false;
  });

  ipcMain.on('pet:request-keyboard-focus', () => {
    if (petWindow && !petWindow.isDestroyed() && !petWindow.isFocused()) {
      petWindow.focus();
    }
  });

  // 回到右下角出生点：拖拽改的是窗口坐标，需主进程把窗口复位到初始 spawn 位置
  ipcMain.on('pet:move-to-corner', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const geo = deskGeometry();
    const nx = geo.hull.x + geo.hull.width - PET_WINDOW_W - 40;
    const ny = geo.hull.y + geo.hull.height - PET_WINDOW_H - 20;
    petWindow.setPosition(nx, ny, false);
  });

  // 闲逛：在屏幕工作区内随机选目标，平滑移动窗口
  ipcMain.on('pet:wander', (_e, durationMs) => {
    if (!petWindow || petWindow.isDestroyed() || moveAnim) return;
    const target = pickWanderTarget(petWindow, 120, 320);
    if (!target) {
      process.stderr.write('[wander] 无可用目标，跳过\n');
      return;
    }
    const b = petWindow.getBounds();
    const dur = Math.max(1200, Number(durationMs) || 2400);
    process.stderr.write('[wander] 起点(' + b.x + ',' + b.y + ') 目标(' + target.x + ',' + target.y + ') 时长' + dur + 'ms\n');
    moveAnim = {
      startX: b.x,
      startY: b.y,
      endX: target.x,
      endY: target.y,
      startTime: Date.now(),
      duration: dur,
    };
    inputBusy = true; // 移动期间保持不穿透
    setWindowIgnore(false);
  });

  // 瞬步：瞬间移动窗口到随机新位置（无插值），配合渲染端残影/闪现特效
  ipcMain.on('pet:blink', () => {
    if (!petWindow || petWindow.isDestroyed() || moveAnim) return;
    const target = pickWanderTarget(petWindow, 240, 640); // 瞬步距离 = 走路的 2 倍
    if (!target) {
      process.stderr.write('[wander] 瞬步无可用目标，跳过\n');
      return;
    }
    process.stderr.write('[wander] 瞬步 → (' + target.x + ',' + target.y + ')\n');
    moveAnim = null;
    petWindow.setPosition(target.x, target.y, false);
    petWindow.webContents.send('pet:moved');
  });

  // 取消闲逛移动
  ipcMain.on('pet:cancel-move', () => {
    moveAnim = null;
    inputBusy = false;
  });
}

// ===== 闲逛/瞬步共用的随机目标点选择 =====
// minDist/maxDist：曼哈顿距离范围；走路与瞬步用不同档位
function pickWanderTarget(win, minDist, maxDist) {
  const geo = deskGeometry();
  const b = win.getBounds();
  const margin = 24;
  const minX = geo.hull.x + margin;
  const minY = geo.hull.y + margin;
  // 关键：用固定的逻辑窗口尺寸（PET_WINDOW_W/H），不用 getBounds() 的 width/height。
  // 高 DPI（150%）下 getBounds() 会把窗口尺寸放大约 1.25 倍，导致 maxY 被错误压缩到
  // 屏幕顶部一小块，窗口漂到顶部后 maxY<=minY，从而「无可用目标」、移动失效。
  const maxX = geo.hull.x + geo.hull.width - PET_WINDOW_W - margin;
  const maxY = geo.hull.y + geo.hull.height - PET_WINDOW_H - margin;
  if (maxX <= minX || maxY <= minY) {
    process.stderr.write(
      '[wander] 屏幕过小：hull=(' + geo.hull.x + ',' + geo.hull.y + ',' + geo.hull.width + ',' + geo.hull.height +
      ') getBounds=(' + b.x + ',' + b.y + ',' + b.width + ',' + b.height +
      ') 逻辑窗口=(' + PET_WINDOW_W + ',' + PET_WINDOW_H + ')\n',
    );
    return null; // 屏幕太小，不移动
  }
  let tx = b.x;
  let ty = b.y;
  for (let i = 0; i < 40; i++) {
    tx = minX + Math.random() * (maxX - minX);
    ty = minY + Math.random() * (maxY - minY);
    const d = Math.abs(tx - b.x) + Math.abs(ty - b.y);
    if (d >= minDist && d <= maxDist) break;
  }
  return { x: Math.round(tx), y: Math.round(ty) };
}

// ===== 指针命中判定（兜底泵：光标离开宠物本体时把透明余量区翻成穿透）=====
const POINTER_POLL_MS = 60;
function startPointerFallback(win) {
  const timer = setInterval(() => {
    if (win.isDestroyed() || inputBusy || !boundsReady) return;
    const bounds = win.getBounds();
    if (bounds.width < 8 || bounds.height < 8) return;
    const point = screen.getCursorScreenPoint();
    // 命中检测：光标是否在窗口内、且落在宠物包围盒（相对窗口内容区）里
    const relX = point.x - bounds.x;
    const relY = point.y - bounds.y;
    const hit =
      relX >= lastBounds.x &&
      relX <= lastBounds.x + lastBounds.width &&
      relY >= lastBounds.y &&
      relY <= lastBounds.y + lastBounds.height;
    setWindowIgnore(!hit);
  }, POINTER_POLL_MS);
  return () => clearInterval(timer);
}

// ===== 拖拽泵：渲染端 mousedown 后，主进程轮询光标屏幕坐标，移动窗口（宠物固定在窗口内）=====
const DRAG_POLL_MS = 16;
function startDragPump(win) {
  const timer = setInterval(() => {
    if (win.isDestroyed() || !dragState) return;
    const point = screen.getCursorScreenPoint();
    const dx = point.x - dragState.sx;
    const dy = point.y - dragState.sy;
    const nx = Math.round(dragState.wx + dx);
    const ny = Math.round(dragState.wy + dy);
    const b = win.getBounds();
    if (b.x !== nx || b.y !== ny) {
      win.setPosition(nx, ny, false);
    }
  }, DRAG_POLL_MS);
  return () => clearInterval(timer);
}

// ===== 闲逛移动泵：插值移动窗口到目标位置 =====
const MOVE_POLL_MS = 16;
function startMovePump(win) {
  const timer = setInterval(() => {
    if (win.isDestroyed() || !moveAnim) return;
    const t = Date.now() - moveAnim.startTime;
    const p = Math.min(1, t / moveAnim.duration);
    // easeInOutQuad
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const nx = Math.round(moveAnim.startX + (moveAnim.endX - moveAnim.startX) * e);
    const ny = Math.round(moveAnim.startY + (moveAnim.endY - moveAnim.startY) * e);
    const b = win.getBounds();
    if (b.x !== nx || b.y !== ny) win.setPosition(nx, ny, false);
    if (p >= 1) {
      moveAnim = null;
      inputBusy = false;
      win.webContents.send('pet:moved');
    }
  }, MOVE_POLL_MS);
  return () => clearInterval(timer);
}

// ===== 宿主存活探测 =====
function startHostWatchdog() {
  if (HOST_PID <= 0) return;
  const timer = setInterval(() => {
    if (hostGone) return;
    try {
      process.kill(HOST_PID, 0); // 信号 0 = 只探测不发送
    } catch (error) {
      if (error.code === 'ESRCH') exitForDeadHost();
    }
  }, HOST_POLL_MS);
  timer.unref?.();
}

// ===== 启动 =====
app.whenReady().then(() => {
  registerIpc();
  createPetWindow();
  startHostWatchdog();
});

app.on('window-all-closed', () => {
  app.quit();
});
