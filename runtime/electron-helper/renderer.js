'use strict';
/**
 * dsh-gptln 桌面 Helper 渲染端：白龙娘在独立透明窗口里的渲染与交互。
 *
 * 数据来源：宿主 webServer 路由（HTTP 直连），经 main.js 注入的 configUrl 拿到真实端口。
 * 交互：待机呼吸、点击碎碎念、拖拽移动、右键菜单（对话 / 和大肥鱼聊天 / 变身 / 回到角落）。
 *
 * @module dsh-gptln/runtime/electron-helper/renderer
 */

// ===== 启动参数（main.js 经 URL query 注入 configUrl）=====
const params = new URLSearchParams(location.search);
const CONFIG_URL = params.get('configUrl') || '';
const ROUTE = (() => {
  try {
    const u = new URL(CONFIG_URL);
    return u.origin + '/dsh-gptln-7340';
  } catch {
    console.error('[dsh-gptln] 未收到 configUrl（宿主端口未知），素材与台词将无法加载');
    return '';
  }
})();

// ===== 素材（静态图）=====
const SPRITES = {
  idle: 'drawing_clean.webp',
  walk: 'run_clean.webp',
  transform: 'transform.png',
};
function assetUrl(name) {
  return `${ROUTE}/pic/${name}`;
}

// ===== 尺寸 =====
const PET_W = 180;
const PET_H = 230;
const MARGIN = Math.round(PET_W * 0.6); // 左右/底部余量（与 main.js 一致：气泡/菜单）
const TOP_MARGIN = 220; // 顶部余量（与 main.js 一致：容纳变身放大到 1.85 倍）

// ===== DOM =====
const root = document.getElementById('root');
root.style.setProperty('--pet-w', PET_W + 'px');
root.style.setProperty('--pet-h', PET_H + 'px');

// 宠物根容器（画布内坐标：left=MARGIN、top=TOP_MARGIN，留出气泡/菜单与变身空间）
const spriteEl = document.createElement('div');
spriteEl.className = 'pet-sprite idle';
spriteEl.style.left = MARGIN + 'px';
spriteEl.style.top = TOP_MARGIN + 'px';

const stage = document.createElement('div');
stage.className = 'pet-stage';
// 变身特效层（旋转光芒 + 光核），置于图片之下，变身时激活
const aura = document.createElement('div');
aura.className = 'pet-aura';
stage.appendChild(aura);
const img = document.createElement('img');
img.className = 'pet-img';
img.src = assetUrl(SPRITES.idle);
img.draggable = false;
stage.appendChild(img);
spriteEl.appendChild(stage);

// 命中层（与图片同尺寸，接收鼠标）
const hit = document.createElement('div');
hit.className = 'pet-hit';
hit.style.width = PET_W + 'px';
hit.style.height = PET_H + 'px';
spriteEl.appendChild(hit);

// 气泡
const bubble = document.createElement('div');
bubble.className = 'pet-bubble';
stage.appendChild(bubble);

// 右键菜单
const menu = document.createElement('div');
menu.className = 'pet-menu';
menu.innerHTML =
  '<div class="pet-menu-item" data-act="chat"><span>和大肥鱼聊聊天 💬</span></div>' +
  '<div class="pet-menu-item" data-act="talk"><span>对话 💭</span></div>' +
  '<div class="pet-menu-divider"></div>' +
  '<div class="pet-menu-item" data-act="walk"><span>走两步 🚶</span></div>' +
  '<div class="pet-menu-item" data-act="blink"><span>瞬步 ⚡</span></div>' +
  '<div class="pet-menu-item" data-act="transform"><span>变身 ✨</span></div>' +
  '<div class="pet-menu-divider"></div>' +
  '<div class="pet-menu-item" data-act="corner"><span>回到角落 🏠</span></div>';
stage.appendChild(menu);

// 对话输入框
const chatbox = document.createElement('div');
chatbox.className = 'pet-chatbox';
chatbox.innerHTML =
  '<button class="close" type="button" title="关闭">✕</button>' +
  '<div class="hint">和龙娘说句话～</div>' +
  '<div class="row"><input type="text" placeholder="比如：你和大肥鱼聊会天" /><button class="send" type="button">发送</button></div>';
stage.appendChild(chatbox);

root.appendChild(spriteEl);

// ===== 状态 =====
let state = 'idle'; // idle | walk | transformed | transforming | talking
let pos = { x: MARGIN, y: TOP_MARGIN }; // 画布内坐标（宠物左上角）
let chatHistory = []; // 对话历史

// ===== 工具 =====
async function fetchLine(path, options) {
  try {
    const res = await fetch(`${ROUTE}${path}`, options);
    if (res.ok) {
      const j = await res.json();
      return j.line || j.text || '';
    }
  } catch (e) {
    /* 忽略 */
  }
  return '';
}

async function fetchJson(path, options) {
  try {
    const res = await fetch(`${ROUTE}${path}`, options);
    if (res.ok) return await res.json();
  } catch (e) {
    /* 忽略 */
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

let sayTimer = null;
function say(text, duration = 4000) {
  if (!text) return;
  bubble.textContent = text;
  bubble.classList.add('is-on');
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => bubble.classList.remove('is-on'), duration);
}

function setState(next) {
  state = next;
  spriteEl.className = 'pet-sprite ' + next;
  if (next === 'idle') img.src = assetUrl(SPRITES.idle);
  else if (next === 'walk') img.src = assetUrl(SPRITES.walk);
  else if (next === 'transformed') img.src = assetUrl(SPRITES.transform);
  // 'transforming' / 'talking' 不换图：过渡动画沿用当前图
}

function playTemporary(cls, ms) {
  const prev = spriteEl.className;
  spriteEl.className = 'pet-sprite ' + cls;
  setTimeout(() => {
    if (spriteEl.className === 'pet-sprite ' + cls) spriteEl.className = prev;
  }, ms);
}

// ===== 位置同步：上报给主进程做穿透命中判定 =====
function syncBounds() {
  const absX = pos.x;
  const absY = pos.y;
  // 上报窗口内容区坐标（spriteEl 已经在 MARGIN 偏移，pos 即内容区坐标）
  if (window.petBridge) {
    window.petBridge.setBounds(absX, absY, PET_W, PET_H);
  }
}

function applyPos() {
  spriteEl.style.left = pos.x + 'px';
  spriteEl.style.top = pos.y + 'px';
  syncBounds();
}

// ===== 光标进出：穿透统一由主进程兜底泵管理，这里不再翻转穿透，避免与主进程竞态 =====
// （拖拽/菜单/输入期间通过 setInputBusy(true) 锁定「不穿透」，由主进程兜底泵尊重 busy 状态）
hit.addEventListener('mouseenter', () => {
  // 进入宠物本体：无需额外动作，主进程兜底泵会自动判断命中并保持可交互
});
hit.addEventListener('mouseleave', () => {
  // 离开宠物本体：交给主进程兜底泵判断是否翻穿透
});

// ===== 点击 / 拖拽窗口 =====
// 拖拽语义：移动「窗口本身」（宠物固定在窗口内），对齐大肥鱼。主进程轮询光标屏幕坐标移动窗口。
let downPos = null; // mousedown 时的光标屏幕坐标
hit.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  // 闲逛中按下：打断走动，改为拖拽/点击
  if (state === 'walk') {
    setState('idle');
    if (window.petBridge) window.petBridge.cancelMove();
    wanderActive = false;
  }
  downPos = { sx: e.screenX, sy: e.screenY };
  hit.classList.add('dragging');
  if (window.petBridge) window.petBridge.dragStart(e.screenX, e.screenY);
});

window.addEventListener('mouseup', async (e) => {
  if (e.button !== 0 || !downPos) return;
  const dx = e.screenX - downPos.sx;
  const dy = e.screenY - downPos.sy;
  const moved = Math.abs(dx) > 3 || Math.abs(dy) > 3;
  hit.classList.remove('dragging');
  if (window.petBridge) window.petBridge.dragEnd();
  downPos = null;
  if (!moved) {
    // 变身期间单击：忽略碎碎念（变身短暂后自动结束，避免状态冲突）
    if (state === 'transforming' || state === 'transformed') return;
    // 单击（无位移）：碎碎念
    playTemporary('squish', 350);
    const line = await fetchLine('/whisper');
    if (line) {
      state = 'talking';
      spriteEl.className = 'pet-sprite talking';
      say(line, 4000);
      setTimeout(() => {
        if (state === 'talking') setState('idle');
      }, 4000);
    }
  }
});

// ===== 右键菜单 =====
hit.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  // 菜单定位：相对宠物左上角
  const rect = spriteEl.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  menu.style.left = Math.min(mx, PET_W - 150) + 'px';
  menu.style.top = (my - 160) + 'px'; // 菜单在宠物上方
  menu.classList.add('is-open');
  if (window.petBridge) {
    window.petBridge.setInputBusy(true);
  }
});

function closeMenu() {
  menu.classList.remove('is-open');
  if (window.petBridge && !chatbox.classList.contains('is-open')) {
    window.petBridge.setInputBusy(false);
  }
}

menu.addEventListener('click', (e) => {
  const item = e.target.closest('.pet-menu-item');
  if (!item) return;
  const act = item.dataset.act;
  closeMenu();
  handleMenuAction(act);
});

window.addEventListener('mousedown', (e) => {
  if (!menu.contains(e.target) && !chatbox.contains(e.target) && !hit.contains(e.target)) {
    closeMenu();
    closeChatbox();
  }
});

// ===== 双宠对话（和大肥鱼聊天）=====
let fishChatting = false; // 防止并发

async function startFishChat(customOpening) {
  if (fishChatting) return;
  fishChatting = true;
  // 对话期间锁定窗口不穿透
  if (window.petBridge) window.petBridge.setInputBusy(true);
  setState('idle');
  try {
    // 开场白
    let opening = customOpening;
    if (!opening) {
      const j = await fetchJson('/opening');
      opening = (j && j.line) || '喂，大肥鱼，陪本龙娘聊聊天！';
    }
    const dialogue = [{ speaker: 'dragon', text: opening }];
    state = 'talking';
    spriteEl.className = 'pet-sprite talking';
    say(opening, 6000);

    let dragonLine = opening;
    const rounds = 6 + Math.floor(Math.random() * 3); // 6~8 轮
    for (let i = 0; i < rounds; i++) {
      const j = await fetchJson('/chat-fish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: dragonLine, history: dialogue }),
      });
      if (!j || !j.ok) {
        say('（大肥鱼好像不在线……）', 3500);
        break;
      }
      const fishReply = j.fishReply || '';
      const nextDragon = j.dragonLine || '';
      const fishPause = j.fishPauseMs || 3500;
      const dragonPause = j.dragonPauseMs || 2000;
      if (fishReply) dialogue.push({ speaker: 'fish', text: fishReply });
      // 大肥鱼已在它自己窗口开口（宿主端 /broadcast），这边停顿等它「说完」
      await sleep(fishPause);
      if (nextDragon) {
        dialogue.push({ speaker: 'dragon', text: nextDragon });
        say(nextDragon, 5000);
        dragonLine = nextDragon;
      } else {
        break;
      }
      await sleep(dragonPause);
    }
  } catch (e) {
    say('（找不到大肥鱼了……）', 3500);
  } finally {
    fishChatting = false;
    setState('idle');
    if (window.petBridge) window.petBridge.setInputBusy(false);
  }
}

// ===== 菜单动作 =====
async function handleMenuAction(act) {
  if (act === 'chat') {
    startFishChat();
  } else if (act === 'talk') {
    openChatbox();
  } else if (act === 'walk') {
    // 手动触发走路（用于测试）
    if (state !== 'idle' || wanderActive) return;
    wanderActive = true;
    doWalk();
  } else if (act === 'blink') {
    // 手动触发瞬步（用于测试）
    if (state !== 'idle' || wanderActive) return;
    wanderActive = true;
    doBlink();
  } else if (act === 'transform') {
    doTransform();
  } else if (act === 'corner') {
    // 回到右下角出生点：拖拽改的是「窗口」坐标，必须由主进程复位窗口位置
    pos.x = MARGIN;
    pos.y = TOP_MARGIN;
    applyPos();
    setState('idle');
    if (window.petBridge) window.petBridge.moveToCorner();
    say('回家啦～', 2000);
  }
}

// ===== 变身：过渡动画 + 群星闪烁特效 + 变身后自动变回 =====
let transformGen = 0;
function playAura() {
  // 先移除再重排再添加，确保每次变身都能重触发一次性的光环动画
  aura.classList.remove('is-on');
  void aura.offsetWidth; // 强制重排
  aura.classList.add('is-on');
  spawnStars(26);
}

// 生成群星：随机分布在宠物周围，各自独立闪烁，动画结束后清理
function spawnStars(count) {
  const colors = ['#ffffff', '#bfe9ff', '#8fd8ff', '#d0ccff', '#a0f0ff', '#c8e6ff'];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const star = document.createElement('span');
    star.className = 'star';
    const angle = Math.random() * Math.PI * 2;
    const radius = 15 + Math.random() * 60; // 15~75px
    const size = 1.2 + Math.random() * 2.6; // 1.2~3.8px
    const x = 75 + Math.cos(angle) * radius;
    const y = 75 + Math.sin(angle) * radius;
    star.style.left = x.toFixed(1) + 'px';
    star.style.top = y.toFixed(1) + 'px';
    star.style.width = size.toFixed(1) + 'px';
    star.style.height = size.toFixed(1) + 'px';
    star.style.background = colors[i % colors.length];
    star.style.setProperty('--tw-dur', (0.7 + Math.random() * 1.3).toFixed(2) + 's');
    star.style.setProperty('--tw-delay', (Math.random() * 1.1).toFixed(2) + 's');
    frag.appendChild(star);
  }
  aura.appendChild(frag);
  // 变身过渡约 1.4s，结束后清理星星
  setTimeout(() => {
    aura.querySelectorAll('.star').forEach((s) => s.remove());
  }, 1600);
}
async function doTransform() {
  if (state === 'transforming' || state === 'transformed') return; // 变身中，忽略重复触发
  const gen = ++transformGen;
  // 变身前：过渡动画（蓄力 + 爆发，沿用当前图）+ 旋转光芒
  setState('transforming');
  playAura();
  say('看好了，本龙娘的真身！', 3000);
  await sleep(1400);
  if (gen !== transformGen) return;
  // 变身后形态
  setState('transformed');
  // 停留几秒后自动变回原样
  await sleep(4500);
  if (gen !== transformGen) return;
  // 变回：同样播放光芒特效
  setState('transforming');
  playAura();
  say('哼，变回来啦～', 2500);
  await sleep(1200);
  if (gen !== transformGen) return;
  setState('idle');
}

// ===== 对话输入框 =====
function openChatbox() {
  chatbox.classList.add('is-open');
  if (window.petBridge) {
    window.petBridge.setInputBusy(true);
  }
  const input = chatbox.querySelector('input');
  input.focus();
  if (window.petBridge) window.petBridge.requestKeyboardFocus();
}

function closeChatbox() {
  chatbox.classList.remove('is-open');
  if (window.petBridge && !menu.classList.contains('is-open')) {
    window.petBridge.setInputBusy(false);
  }
}

chatbox.querySelector('button.send').addEventListener('click', submitChat);
chatbox.querySelector('button.close').addEventListener('click', closeChatbox);
chatbox.querySelector('input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitChat();
  else if (e.key === 'Escape') closeChatbox();
});

async function submitChat() {
  const input = chatbox.querySelector('input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';

  // 意图识别：提到大肥鱼 → 触发双宠对话（并转发要带的话）
  if (detectFishIntent(text)) {
    closeChatbox();
    startFishChat(extractRelay(text) || null);
    return;
  }

  // 普通对话：发送后自动关闭输入框，回复显示在气泡里
  closeChatbox();
  state = 'talking';
  spriteEl.className = 'pet-sprite talking';
  chatHistory.push({ speaker: 'user', text });
  const line = await fetchLine('/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, history: chatHistory.slice(0, -1) }),
  });
  if (line) {
    chatHistory.push({ speaker: 'dragon', text: line });
    say(line, 5000);
  }
  setTimeout(() => {
    if (state === 'talking') setState('idle');
  }, 5000);
}

// ===== 意图识别：是否让龙娘去找大肥鱼 / 提取要转达的话 =====
function detectFishIntent(text) {
  return /大肥鱼|肥鱼|鲸鱼|那条鱼|小鱼|鱼娘/.test(text) && /说|告诉|转告|聊|问|喊|叫|打招呼|招呼|找/.test(text);
}
function extractRelay(text) {
  // 引号内容优先
  let m = text.match(/[「『"“']([^」』"”']+)[」』"”']/);
  if (m && m[1].trim()) return m[1].trim();
  // 「说/告诉/转告/喊/问」之后的内容
  m = text.match(/(?:说|告诉|转告|喊|问)\s*(?:大肥鱼|肥鱼|它|他|她|鱼)?\s*[：:，,]?\s*(.+)$/);
  if (m && m[1].trim()) return m[1].trim();
  return null;
}

// ===== 闲逛：待机时随机移动（走路 50% / 瞬步 50%）=====
let wanderActive = false;
function startWander() {
  if (wanderActive || state !== 'idle') return;
  if (menu.classList.contains('is-open') || chatbox.classList.contains('is-open') || fishChatting) return;
  wanderActive = true;
  if (Math.random() < 0.5) doWalk();
  else doBlink();
}

// 走路：主进程平滑插值移动窗口 + 走路动画
function doWalk() {
  setState('walk');
  const dur = 3000 + Math.round(Math.random() * 2000); // 3000~5000ms：比最初慢、但足够明显可见
  console.log('[wander] 走路触发，时长 ' + dur + 'ms');
  if (window.petBridge) window.petBridge.wander(dur);
  // 兜底：若没收到 moved 回执，超时强制回 idle
  setTimeout(() => {
    if (state === 'walk') setState('idle');
    wanderActive = false;
  }, dur + 1000);
}

// 瞬步：向固定方向冲刺(带残影) → 消失瞬移 → 反方向冲入现身(带残影)
async function doBlink() {
  console.log('[wander] 瞬步触发');
  state = 'blink';
  if (window.petBridge) window.petBridge.setInputBusy(true);
  const dir = Math.random() < 0.5 ? -1 : 1; // 冲刺方向：-1 左 / +1 右
  spriteEl.style.setProperty('--dash-dir', String(dir));
  // 阶段1：向 dir 冲刺 0.5s，沿途拖出冰蓝残影
  spriteEl.className = 'pet-sprite dash-out';
  spawnAfterimageTrail(dir, 6);
  await sleep(500);
  // 阶段2：瞬移
  if (window.petBridge) window.petBridge.blink();
  await sleep(60);
  // 阶段3：从 dir 反方向冲入现身，同样带残影
  spriteEl.className = 'pet-sprite dash-in';
  spawnAfterimageTrail(dir, 6);
  await sleep(500);
  spriteEl.style.removeProperty('--dash-dir');
  setState('idle');
  wanderActive = false;
  if (window.petBridge) window.petBridge.setInputBusy(false);
}

// 沿途生成残影：残影沿冲刺反方向逐级错开飘散，形成拖尾
function spawnAfterimageTrail(dir, count) {
  for (let i = 0; i < count; i++) {
    setTimeout(() => {
      const ai = document.createElement('img');
      ai.className = 'afterimage';
      ai.src = img.src;
      ai.draggable = false;
      const trail = -dir * (24 + i * 26); // 残影在冲刺反方向（身后），逐级更远
      ai.style.setProperty('--trail-x', trail + 'px');
      stage.insertBefore(ai, img);
      ai.addEventListener('animationend', () => ai.remove(), { once: true });
    }, i * 55); // 逐个生成，形成连续拖尾
  }
}

if (window.petBridge) {
  window.petBridge.onMoveDone(() => {
    wanderActive = false;
    if (state === 'walk') setState('idle');
  });
}

// ===== 定时碎碎念 & 微动作 =====
function startLoops() {
  // 开场白
  (async () => {
    const line = await fetchLine('/opening');
    if (line) say(line, 5000);
  })();

  // 定时碎碎念
  setTimeout(function whisperLoop() {
    if (state === 'idle') {
      (async () => {
        const line = await fetchLine('/whisper');
        if (line && state === 'idle') say(line, 5000);
      })();
    }
    setTimeout(whisperLoop, 60000);
  }, 15000);

  // 微动作（眨眼/拉伸）
  setTimeout(function microLoop() {
    if (state === 'idle') {
      const r = Math.random();
      if (r < 0.7) playTemporary('blink', 280);
      else if (r < 0.85) playTemporary('squish', 900);
    }
    setTimeout(microLoop, 2500 + Math.random() * 4000);
  }, 2500);

  // 闲逛：待机时随机走动（每隔 15~35s 检查一次，75% 概率触发）
  setTimeout(function wanderLoop() {
    if (state === 'idle' && Math.random() < 0.75) startWander();
    setTimeout(wanderLoop, 15000 + Math.random() * 20000);
  }, 18000);
}

// ===== 启动 =====
applyPos();
startLoops();
console.log('[dsh-gptln] 桌面 Helper 渲染端已启动，ROUTE =', ROUTE);
