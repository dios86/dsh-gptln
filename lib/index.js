// ============================================================================
// dsh-gptln 宿主半侧入口（Cordis 插件）
// 白龙娘（GPT 龙娘）桌宠的核心逻辑：人设、碎碎念、对话（复用 Ollama 本地模型）
// ============================================================================
import { join, dirname, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, createReadStream, statSync } from "node:fs";
import { spawn } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = join(__dirname, "..");

// ===== 桌面 Helper（独立窗口）相关常量 =====
const HELPER_MAIN = join(PACKAGE_ROOT, "runtime", "electron-helper", "main.js");
const HELPER_APP_NAME = "dsh-gptln-electron-helper";
function electronLandingDir() {
  return join(dshHomeDir(), "electron");
}
function defaultElectronExe() {
  const rel = process.platform === "win32"
    ? "electron.exe"
    : process.platform === "darwin"
      ? join("Electron.app", "Contents", "MacOS", "Electron")
      : "electron";
  return join(electronLandingDir(), rel);
}
function resolveElectronExe() {
  const candidates = [process.env.DSH_GPTLN_ELECTRON_PATH, defaultElectronExe()].filter(Boolean);
  for (const c of candidates) {
    try {
      if (existsSync(c) && statSync(c).size > 0) return c;
    } catch { /* 继续 */ }
  }
  return null;
}

// ===== 插件元信息（Cordis 契约）=====
export const name = "gptln";
export const inject = ["webServer"];

// ===== 常量 =====
const ROUTE_SEGMENT = "/dsh-gptln-7340";
const LLM_BASE = "http://127.0.0.1:11434"; // Ollama 默认地址
const LLM_MODEL = process.env.DSH_GPTLN_MODEL || "qwen3.5:4b";
const DATA_DIR_NAME = "dsh-gptln";
const PET_ID = "main"; // dsh-pet（大肥鱼）的宠物 id

// DSH 端口（apply 里 webServer 就绪后设置；dsh-pet 与 dsh-gptln 挂在同一 webServer 上，端口一致）
let dshPetPort = 0;
function dshPetBase() {
  return `http://127.0.0.1:${dshPetPort}/dsh-pet-7340`;
}

// ===== 工具函数 =====
function dshHomeDir() {
  const userProfile = process.env.USERPROFILE || process.env.HOME || "";
  return process.env.DSH_HOME || join(userProfile, ".dsh");
}
function dataDir() {
  const home = dshHomeDir();
  const dir = join(home, DATA_DIR_NAME);
  if (!existsSync(dir)) {
    try { mkdirSync(dir, { recursive: true }); } catch {}
  }
  return dir;
}

// 读配置：先读用户层 ~/.dsh/dsh-gptln/main-config.jsonc，缺失则读包内默认
function readConfig() {
  const userFile = join(dataDir(), "main-config.jsonc");
  const defaultFile = join(PACKAGE_ROOT, "assets", "config", "config.jsonc");
  let cfg = {};
  for (const f of [defaultFile, userFile]) {
    try {
      const raw = readFileSync(f, "utf8");
      // 去掉 // 和 /* */ 注释后解析
      const cleaned = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      cfg = { ...cfg, ...JSON.parse(cleaned) };
    } catch { /* 忽略解析失败 */ }
  }
  return cfg;
}

function log(msg) {
  try {
    const file = join(dataDir(), "logs.txt");
    appendFileSync(file, `[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
  console.log(`[dsh-gptln] ${msg}`);
}

// 读取请求 body
function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; });
    req.on("end", () => {
      try { resolve(JSON.parse(data || "{}")); }
      catch { resolve({}); }
    });
  });
}

function sendJson(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

// ===== 白龙娘人设 =====
const DRAGON_PERSONA = `你是一只叫「龙娘」的 GPT 白龙娘桌宠，傲娇又可爱。你对住在同一个桌面上的 DeepSeek 大肥鱼（蓝发女仆鲸鱼娘）既好奇又想找它玩。你说话简短（1~2 句），语气傲娇，偶尔吐槽，不要长篇大论。
注意：你只输出台词正文，绝对不要输出任何说话人前缀或标签（如「龙娘：」「【龙娘】」等），也不要复述别人的话。`;

const FISH_PERSONA = `你是一只叫「大肥鱼」的 DeepSeek 蓝发小女仆鲸鱼娘，住在主人桌面上。你对旁边那只叫「龙娘」的 GPT 白龙娘既有点嫌弃又觉得它可爱，会跟它斗嘴。你说话简短（1~2 句），温柔里带点俏皮和毒舌，偶尔装可怜。记住你是鲸鱼娘，不是龙娘，绝不要自称「本龙娘」。
注意：你只输出台词正文，绝对不要输出任何说话人前缀或标签，也不要复述别人的话。`;

const OPENING_LINES = [
  "喂，那边的大肥鱼，你今天怎么这么安静呀？",
  "哼，本龙娘有点无聊了，陪我说说话嘛。",
  "大肥鱼！别只顾着吃白饭，来聊天！",
  "听说你会碎碎念，让本龙娘也听听嘛～",
];

// ===== Ollama 对话调用 =====
async function ollamaChat(messages, maxTokens = 80) {
  const res = await fetch(`${LLM_BASE}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: LLM_MODEL, messages, think: false, stream: false,
      options: { temperature: 0.95, num_predict: maxTokens },
    }),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}`);
  const j = await res.json();
  let txt = (j.message?.content || "").trim();
  if (txt) {
    txt = txt
      .replace(/^\s*(?:[（(【\[][^）)】\]]{0,4}[）)】\]]?)\s*[:：]\s*/, "")
      .replace(/^[🐉🦎🐲🐟🐳🐋]\s*[:：]\s*/, "");
  }
  return txt;
}

// 生成龙娘台词（可带历史）
async function dragonSays(prevMsg, history) {
  try {
    const msgs = [{ role: "system", content: DRAGON_PERSONA }];
    if (history && history.length) {
      for (const h of history.slice(-8)) {
        msgs.push({ role: h.speaker === "dragon" ? "assistant" : "user", content: h.text });
      }
    }
    if (prevMsg) msgs.push({ role: "user", content: prevMsg });
    const txt = await ollamaChat(msgs);
    if (txt) return txt;
  } catch (e) {
    log("龙娘 Ollama 调用失败：" + e.message);
  }
  const REACTIONS = [
    "哼，这算什么回答嘛～",
    "哦？你居然会这么想，有意思。",
    "（歪头）真的吗？本龙娘才不信呢。",
    "哼哼，算你有点道理。",
    "那然后呢？继续说呀！",
    "（小声嘀咕）这家伙偶尔还挺会聊天的……",
  ];
  return REACTIONS[Math.floor(Math.random() * REACTIONS.length)];
}

// ===== 阅读时长估算（大肥鱼/龙娘都是纯文字气泡，按默读速度）=====
function estimateReadingMs(text) {
  if (!text) return 2000;
  const s = String(text);
  let cjk = 0, latin = 0, punct = 0;
  for (const ch of s) {
    if (/[，。！？…；：、,.!?;:]/.test(ch)) punct++;
    else if (/[\u4e00-\u9fff]/.test(ch)) cjk++;
    else if (/[A-Za-z0-9]/.test(ch)) latin++;
    else if (ch !== " " && ch !== "\n") cjk++;
  }
  const ms = cjk * 150 + latin * 70 + punct * 200;
  return Math.round(Math.max(800, Math.min(4500, ms)));
}

// ===== 用 Ollama 生成大肥鱼台词（独立人设，带历史，避免串味/重复）=====
async function fishSays(history) {
  try {
    const msgs = [{ role: "system", content: FISH_PERSONA }];
    if (history && history.length) {
      for (const h of history.slice(-8)) {
        // 大肥鱼视角：fish=自己(assistant)、dragon=龙娘对她说的话(user)
        msgs.push({ role: h.speaker === "fish" ? "assistant" : "user", content: h.text });
      }
    }
    msgs.push({ role: "user", content: "请以大肥鱼的口吻接一句，简短（1~2句），温柔俏皮带点毒舌。" });
    const txt = await ollamaChat(msgs);
    if (txt) return txt;
  } catch (e) {
    log("大肥鱼 Ollama 调用失败：" + e.message);
  }
  const REACTIONS = [
    "哼，就这？还想跟我斗嘴？",
    "你、你才无聊呢！",
    "（扭过脸）谁要理你呀。",
    "略略略～你来抓我呀。",
    "（小声）这家伙怎么又来了……",
  ];
  return REACTIONS[Math.floor(Math.random() * REACTIONS.length)];
}

// ===== 让大肥鱼在自己窗口「开口」说出指定文本（调 dsh-pet /broadcast）=====
async function fishSpeak(text, durationMs) {
  if (!dshPetPort || dshPetPort <= 0) {
    log("双宠对话：DSH 端口未就绪，跳过让大肥鱼开口");
    return { ok: false, reason: "no-port" };
  }
  const duration = durationMs ?? estimateReadingMs(text);
  const q = new URLSearchParams({ pet: PET_ID, surface: "desktop" });
  try {
    const res = await fetch(`${dshPetBase()}/broadcast?${q}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, speak: false, anim: true, duration }),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok || r.ok === false) {
      log(`大肥鱼开口失败：${r.reason || res.status} ${r.message || ""}`);
    }
    return r;
  } catch (e) {
    log("大肥鱼开口调用失败（忽略）：" + e.message);
    return { ok: false, reason: e.message };
  }
}

// ===== 指令改写：把用户指令翻译成龙娘口吻的一句「对大肥鱼说的话」=====
async function rewriteOpening(instruction) {
  try {
    const msgs = [
      { role: "system", content: "你是白龙娘桌宠。主人对你说一句指令（比如「你和大肥鱼聊天，问问她晚上吃了什么」），你要把这条指令转述成你自己对大肥鱼说的一句自然的话，直接开口问/说。规则：1. 只输出这一句话本身，不要任何前缀、引号、解释。2. 用龙娘傲娇俏皮的口吻，称呼对方为「大肥鱼」。3. 把指令里的问题/话题保留下来，但改成你自己在问/在说。4. 简短，1 句即可。" },
      { role: "user", content: instruction },
    ];
    const res = await fetch(`${LLM_BASE}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: LLM_MODEL, messages: msgs, think: false, stream: false,
        options: { temperature: 0.8, num_predict: 120 },
      }),
    });
    if (res.ok) {
      const j = await res.json();
      const txt = (j.message?.content || "").trim();
      if (txt) return txt;
    }
  } catch (e) {
    log("指令改写失败，回退原文：" + e.message);
  }
  return instruction;
}

// 碎碎念：生成一句白龙娘的碎碎念
async function whisper() {
  const cfg = readConfig();
  const prompt = cfg.whisperPrompt || DRAGON_PERSONA;
  try {
    const msgs = [
      { role: "system", content: prompt },
      { role: "user", content: "碎碎念一句，20字以内，傲娇俏皮。" },
    ];
    const txt = await ollamaChat(msgs, 40);
    if (txt) return txt;
  } catch (e) {
    log("碎碎念 Ollama 调用失败：" + e.message);
  }
  return OPENING_LINES[Math.floor(Math.random() * OPENING_LINES.length)];
}

// ===== HTTP 路由处理 =====
const MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

// 素材静态文件：/pic/<文件名> → 插件包 assets/pic/ 下的文件
function resolvePicFile(urlPath) {
  const seg = "/pic/";
  if (!urlPath.startsWith(seg)) return null;
  const name = urlPath.slice(seg.length);
  // 防目录穿越：只允许纯文件名
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) return null;
  const file = join(PACKAGE_ROOT, "assets", "pic", name);
  if (!existsSync(file)) return null;
  return file;
}

async function handleRoute(pathname, method, body) {
  // 健康检查
  if (pathname === "/health" && method === "GET") {
    log("[诊断] client 端已成功访问 /health（说明 client 插件已加载并运行）");
    return { kind: "json", status: 200, obj: { ok: true, name: "dsh-gptln", model: LLM_MODEL } };
  }

  // 配置
  if (pathname === "/config" && method === "GET") {
    return { kind: "json", status: 200, obj: { ok: true, config: readConfig() } };
  }

  // 素材静态文件（图片）
  if (pathname.startsWith("/pic/") && method === "GET") {
    const file = resolvePicFile(pathname);
    if (file) {
      const ext = extname(file).toLowerCase();
      return { kind: "file", file, contentType: MIME[ext] || "application/octet-stream" };
    }
    return { kind: "json", status: 404, obj: { ok: false, error: "asset not found" } };
  }

  // 开场白
  if (pathname === "/opening" && method === "GET") {
    const line = OPENING_LINES[Math.floor(Math.random() * OPENING_LINES.length)];
    return { kind: "json", status: 200, obj: { ok: true, line } };
  }

  // 碎碎念
  if (pathname === "/whisper" && method === "GET") {
    const line = await whisper();
    return { kind: "json", status: 200, obj: { ok: true, line } };
  }

  // 对话：白龙娘接一句（带历史）
  if (pathname === "/chat" && method === "POST") {
    const text = (body.text || "").toString().trim();
    const history = Array.isArray(body.history) ? body.history : [];
    if (!text && history.length === 0) {
      return { kind: "json", status: 400, obj: { ok: false, error: "缺少 text 字段" } };
    }
    const line = await dragonSays(text, history);
    return { kind: "json", status: 200, obj: { ok: true, line } };
  }

  // 双宠对话单步：龙娘一句话 → 大肥鱼回复（并在自己窗口开口）→ 龙娘接话
  // body: { text: 龙娘这句话, history?: [{speaker,text}...] }
  if (pathname === "/chat-fish" && method === "POST") {
    const text = (body.text || "").toString().trim();
    const history = Array.isArray(body.history) ? body.history : [];
    if (!text) {
      return { kind: "json", status: 400, obj: { ok: false, error: "缺少 text 字段" } };
    }
    try {
      // 1. 大肥鱼台词（独立人设 + 完整历史，避免串味）
      const fishReply = await fishSays(history);
      const fishPauseMs = estimateReadingMs(fishReply);
      // 2. 并行：大肥鱼开口（/broadcast）+ 龙娘接话（Ollama 生成）
      const [broadcastResult, dragonLine] = await Promise.all([
        fishReply ? fishSpeak(fishReply, fishPauseMs).catch(() => null) : Promise.resolve(null),
        dragonSays(fishReply, history),
      ]);
      const dragonPauseMs = estimateReadingMs(dragonLine);
      return {
        kind: "json", status: 200,
        obj: { ok: true, fishReply, dragonLine, fishPauseMs, dragonPauseMs, fishSpoke: !!(broadcastResult && broadcastResult.ok) },
      };
    } catch (e) {
      return { kind: "json", status: 502, obj: { ok: false, error: e.message } };
    }
  }

  return { kind: "json", status: 404, obj: { ok: false, error: "not found" } };
}

// ===== 插件 apply =====
export function apply(ctx) {
  // 注册 HTTP 路由（复用 DSH webServer 服务）
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: ROUTE_SEGMENT,
    handler: async (req, res) => {
      const abort = new AbortController();
      const onClose = () => abort.abort();
      res.on("close", onClose);
      try {
        const readsBody = req.method === "PUT" || req.method === "POST" || req.method === "PATCH";
        const body = readsBody ? await readBody(req) : void 0;
        // prefix 路由下 req.url 是完整路径（如 /dsh-gptln-7340/health），
        // 需去掉 ROUTE_SEGMENT 前缀，得到真正的子路径（/health 等）。
        let pathname = "/";
        try {
          const u = new URL(req.url ?? "/", "http://x");
          const p = u.pathname;
          pathname = p.startsWith(ROUTE_SEGMENT)
            ? (p.slice(ROUTE_SEGMENT.length) || "/")
            : p;
        } catch { /* 保留默认 "/" */ }
        const result = await handleRoute(pathname, req.method ?? "GET", body);
        res.off("close", onClose);
        if (result.kind === "json") sendJson(res, result.status, result.obj);
        else if (result.kind === "text") res.end(result.body);
        else if (result.kind === "file") {
          // 返回静态文件
          try {
            const total = statSync(result.file).size;
            res.writeHead(200, {
              "content-type": result.contentType,
              "content-length": total,
              "cache-control": "public, max-age=3600",
            });
            createReadStream(result.file).pipe(res);
          } catch (e) {
            sendJson(res, 404, { ok: false, error: "file not found" });
          }
        }
        else res.end();
      } catch (e) {
        res.off("close", onClose);
        if (!res.destroyed && !res.writableEnded) {
          ctx.logger?.warn?.(`[dsh-gptln] route failed: ${e instanceof Error ? e.message : String(e)}`);
          sendJson(res, 500, { ok: false, error: "internal error" });
        }
      }
    }
  }), `dsh-gptln: ${ROUTE_SEGMENT} route`);

  log(`白龙娘桌宠已启动（模型：${LLM_MODEL}）`);

  // 确保拿到 DSH 端口（供双宠对话调用大肥鱼 /broadcast 接口；dsh-pet 与本插件同挂一个 webServer）
  const ensureDshPort = () => {
    if (dshPetPort > 0) return;
    const p = typeof ctx.webServer?.port === "number" ? ctx.webServer.port : 0;
    if (p > 0) {
      dshPetPort = p;
      log(`双宠对话：已获取 DSH 端口 ${p}`);
    } else {
      setTimeout(ensureDshPort, 500);
    }
  };
  ensureDshPort();

  // ===== 桌面 Helper（独立透明置顶窗口）=====
  // 对齐 dsh-pet 的独立桌宠体验：spawn Electron 子进程，加载 runtime/electron-helper/main.js，
  // 白龙娘浮在桌面上，最小化/关闭 DSH 主窗口都不会把它收起来。
  startDesktopHelper(ctx);
}

// ===== 桌面 Helper 管理 =====
let helperChild = null;
let helperStarting = false;
let helperStartTimer = null;

function startDesktopHelper(ctx) {
  // 环境变量开关：DSH_GPTLN_DESKTOP=0 可关闭桌面窗口（只保留 DSH 界面内的 overlay）
  if (process.env.DSH_GPTLN_DESKTOP === "0") {
    log("已禁用桌面 Helper（DSH_GPTLN_DESKTOP=0）");
    return;
  }
  if (helperChild || helperStarting) return;

  const port = typeof ctx.webServer?.port === "number" ? ctx.webServer.port : 0;
  if (!port || port <= 0) {
    // 端口尚未就绪，每 500ms 重试
    if (!helperStartTimer) {
      helperStartTimer = setTimeout(() => {
        helperStartTimer = null;
        startDesktopHelper(ctx);
      }, 500);
    }
    return;
  }

  helperStarting = true;
  const electronExe = resolveElectronExe();
  if (!electronExe) {
    log(`未找到 Electron 可执行文件（${defaultElectronExe()}），桌面 Helper 无法启动。可设置 DSH_GPTLN_ELECTRON_PATH 指定。`);
    helperStarting = false;
    return;
  }

  let origin = `http://127.0.0.1:${port}`;
  try {
    origin = ctx.webServer.getOrigin?.() || origin;
  } catch { /* 保留默认 */ }
  const configUrl = `${origin}${ROUTE_SEGMENT}/config`;

  const env = {
    ...process.env,
    DSH_GPTLN_HOST_PID: String(process.pid),
    DSH_GPTLN_CONFIG_URL: configUrl,
  };
  delete env.ELECTRON_RUN_AS_NODE; // 关键：否则 Electron 以纯 Node 模式启动，内置 electron 模块不注册

  let child;
  try {
    child = spawn(electronExe, [HELPER_MAIN], {
      cwd: dshHomeDir(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (e) {
    log(`桌面 Helper spawn 失败：${e.message}`);
    helperStarting = false;
    return;
  }

  helperChild = child;
  helperStarting = false;

  child.stdout.on("data", (chunk) => { /* 忽略渲染端 stdout */ });
  child.stderr.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) {
      const t = line.trim();
      if (t) log(`[桌面] ${t}`);
    }
  });
  child.once("error", (error) => {
    log(`桌面 Helper 启动失败：${error.message}`);
    helperChild = null;
  });
  child.once("exit", (code, signal) => {
    log(`桌面 Helper 已退出（code=${code}${signal ? ", signal=" + signal : ""}）`);
    helperChild = null;
  });

  log(`桌面 Helper 已启动（electron=${electronExe}，config=${configUrl}）`);
}
