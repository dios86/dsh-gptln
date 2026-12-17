// ============================================================================
// dsh-gptln 浏览器半侧（client）—— 白龙娘桌宠在 DSH 界面里的渲染
//
// 对齐 dsh-pet 的加载契约：
//   window.__ModuleLoader__.load({ id, factory })
//   factory = (require) => ({ apply, inject, name })
//   apply(ctx) 通过 ctx.slots.inject("shell.overlay", ...) 挂一个 React 组件，
//   把白龙娘渲染进 DSH 界面的 overlay 插槽（DSH 是 React 应用，不能直接 append 裸 DOM）。
// ============================================================================
(() => {
  const ROUTE_SEGMENT = "/dsh-gptln-7340";

  function mountPrefixOf(baseURI) {
    if (!baseURI) return "";
    try {
      const url = new URL(baseURI);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      return url.pathname.replace(/\/+$/, "");
    } catch { return ""; }
  }
  const ROUTE_PATH =
    mountPrefixOf(typeof document !== "undefined" ? document.baseURI : "") + ROUTE_SEGMENT;

  // 素材路径：走宿主端的静态资源路由 /dsh-gptln-7340/pic/<name>
  const SPRITES = {
    idle: "drawing_clean.webp",
    walk: "run_clean.webp",
    transform: "transform.png",
  };
  function assetUrl(name) {
    return `${ROUTE_PATH}/pic/${name}`;
  }

  // ===== 样式 =====
  const STYLE = `
    .dsh-gptln-root { position: fixed; z-index: 999999; pointer-events: none; }
    .dsh-gptln-root * { box-sizing: border-box; }
    .dsh-gptln-pet { position: relative; width: 180px; height: 230px; pointer-events: auto; cursor: grab; user-select: none; -webkit-user-select: none; }
    .dsh-gptln-pet .sprite { position: absolute; inset: 0; background-size: contain; background-position: center bottom; background-repeat: no-repeat; transform-origin: 50% 90%; will-change: transform; }
    .dsh-gptln-pet .sprite-inner { position: absolute; inset: 0; background-size: contain; background-position: center bottom; background-repeat: no-repeat; transform-origin: 50% 90%; will-change: transform; }
    .dsh-gptln-bubble { position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); background: rgba(255,255,255,0.96); color: #4a3a6a; padding: 8px 14px; border-radius: 12px; font-size: 13px; max-width: 200px; white-space: pre-wrap; box-shadow: 0 4px 16px rgba(0,0,0,0.18); display: none; pointer-events: none; }
    .dsh-gptln-bubble.show { display: block; animation: dsh-gptln-pop 0.2s ease-out; }
    @keyframes dsh-gptln-pop { 0% { transform: translateX(-50%) scale(0.7); opacity: 0; } 100% { transform: translateX(-50%) scale(1); opacity: 1; } }
    .dsh-gptln-pet.idle .sprite-inner { animation: dsh-gptln-idle 3.4s ease-in-out infinite; }
    @keyframes dsh-gptln-idle { 0%,100% { transform: translateX(0) rotate(-1.5deg) scale(1,1); } 15% { transform: translateX(3px) rotate(0.5deg) scale(1.02,0.98); } 30% { transform: translateX(0) rotate(1.5deg) scale(1,1.02) translateY(-2px); } 45% { transform: translateX(-3px) rotate(-0.5deg) scale(1.02,0.98); } 60% { transform: translateX(0) rotate(-1deg) scale(1,1); } 75% { transform: translateX(2px) rotate(0.8deg) scale(1.015,0.99); } 100% { transform: translateX(0) rotate(-1.5deg) scale(1,1); } }
    .dsh-gptln-pet.walk .sprite { animation: dsh-gptln-walkPose 0.85s ease-in-out infinite; }
    .dsh-gptln-pet.walk .sprite-inner { animation: dsh-gptln-walkBounce 0.85s ease-in-out infinite; }
    @keyframes dsh-gptln-walkPose { 0%,100% { transform: rotate(0deg) skewX(2deg); } 25% { transform: rotate(-1.5deg) skewX(2deg); } 50% { transform: rotate(0deg) skewX(3deg); } 75% { transform: rotate(1.5deg) skewX(2deg); } }
    @keyframes dsh-gptln-walkBounce { 0%,100% { transform: translateY(0) scale(1,1); } 25% { transform: translateY(-3px) scale(1.02,0.98); } 50% { transform: translateY(-7px) scale(1.03,0.94); } 75% { transform: translateY(-3px) scale(1.02,0.98); } }
    .dsh-gptln-pet.blink .sprite-inner { animation: dsh-gptln-blink 0.28s ease-in-out; }
    @keyframes dsh-gptln-blink { 0%,100% { transform: scaleY(1); } 50% { transform: scale(1.015,0.92); } }
    .dsh-gptln-pet.stretch .sprite-inner { animation: dsh-gptln-stretch 0.9s ease-in-out; }
    @keyframes dsh-gptln-stretch { 0% { transform: scale(1,1) translateY(0); } 40% { transform: scale(1.04,0.96) translateY(2px); } 70% { transform: scale(0.99,1.03) translateY(-6px); } 100% { transform: scale(1,1) translateY(0); } }
    .dsh-gptln-pet.talking .sprite-inner { animation: dsh-gptln-talk 0.9s ease-in-out infinite; }
    @keyframes dsh-gptln-talk { 0%,100% { transform: translateY(0) rotate(0deg) scale(1,1); } 20% { transform: translateY(-2px) rotate(-0.6deg) scale(1.01,0.99); } 40% { transform: translateY(0) rotate(0.5deg) scale(0.99,1.01); } 60% { transform: translateY(-1px) rotate(-0.3deg) scale(1.005,0.995); } 80% { transform: translateY(0) rotate(0.2deg) scale(1,1); } }
    .dsh-gptln-pet.squish .sprite-inner { animation: dsh-gptln-squish 0.35s ease-out; }
    @keyframes dsh-gptln-squish { 0% { transform: scale(1.25,0.72); } 60% { transform: scale(0.92,1.08); } 100% { transform: scale(1,1); } }
    .dsh-gptln-pet.transformed .sprite-inner { transform: scale(1.7); transform-origin: 50% 92%; animation: dsh-gptln-transformIdle 2.4s ease-in-out infinite; }
    @keyframes dsh-gptln-transformIdle { 0%,100% { transform: scale(1.7) translateY(0); } 50% { transform: scale(1.74,1.66) translateY(-8px); } }
  `;

  let styleInjected = false;
  function ensureStyle() {
    if (styleInjected) return;
    if (document.getElementById("dsh-gptln-style")) { styleInjected = true; return; }
    const style = document.createElement("style");
    style.id = "dsh-gptln-style";
    style.textContent = STYLE;
    document.head.appendChild(style);
    styleInjected = true;
  }

  // ===== 白龙娘 React 组件 =====
  function makePetComponent(react) {
    const { useEffect, useRef, useState } = react;

    function PetComponent() {
      const rootRef = useRef(null);
      const petRef = useRef(null);
      const spriteInnerRef = useRef(null);
      const bubbleRef = useRef(null);
      const posRef = useRef(null);
      const stateRef = useRef("idle");
      const [sprite, setSprite] = useState("idle");

      if (posRef.current === null) {
        posRef.current = {
          x: window.innerWidth - 220,
          y: window.innerHeight - 280,
        };
      }

      async function fetchLine(path, options) {
        try {
          const res = await fetch(`${ROUTE_PATH}${path}`, options);
          if (res.ok) {
            const j = await res.json();
            return j.line || j.text || "";
          }
        } catch (e) { /* 忽略 */ }
        return "";
      }

      function say(text, duration = 4000) {
        const bubble = bubbleRef.current;
        if (!bubble || !text) return;
        bubble.textContent = text;
        bubble.classList.add("show");
        clearTimeout(say._t);
        say._t = setTimeout(() => bubble.classList.remove("show"), duration);
      }

      useEffect(() => {
        const root = rootRef.current;
        const pet = petRef.current;

        function applySprite(name) {
          const inner = spriteInnerRef.current;
          if (inner) inner.style.backgroundImage = `url("${assetUrl(SPRITES[name])}")`;
        }
        applySprite(sprite);

        const pos = posRef.current;
        root.style.left = pos.x + "px";
        root.style.top = pos.y + "px";

        const onClick = async () => {
          pet.classList.add("squish");
          setTimeout(() => pet.classList.remove("squish"), 350);
          const line = await fetchLine("/whisper");
          if (line) say(line, 4000);
        };
        pet.addEventListener("click", onClick);

        let dragging = false, startX = 0, startY = 0, origX = 0, origY = 0;
        const onDown = (e) => {
          if (e.button !== 0) return;
          dragging = true;
          startX = e.clientX; startY = e.clientY;
          origX = pos.x; origY = pos.y;
          pet.style.cursor = "grabbing";
        };
        const onMove = (e) => {
          if (!dragging) return;
          pos.x = origX + (e.clientX - startX);
          pos.y = origY + (e.clientY - startY);
          root.style.left = pos.x + "px";
          root.style.top = pos.y + "px";
        };
        const onUp = () => {
          dragging = false;
          pet.style.cursor = "grab";
        };
        pet.addEventListener("mousedown", onDown);
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);

        let microTimer = null;
        function microLoop() {
          if (stateRef.current === "idle") {
            const r = Math.random();
            if (r < 0.7) {
              pet.classList.add("blink");
              setTimeout(() => pet.classList.remove("blink"), 280);
            } else if (r < 0.85) {
              pet.classList.add("stretch");
              setTimeout(() => pet.classList.remove("stretch"), 900);
            }
          }
          microTimer = setTimeout(microLoop, 2500 + Math.random() * 4000);
        }
        microLoop();

        let whisperTimer = null;
        async function whisperLoop() {
          const line = await fetchLine("/whisper");
          if (line && stateRef.current === "idle") say(line, 5000);
          whisperTimer = setTimeout(whisperLoop, 60000);
        }
        whisperTimer = setTimeout(whisperLoop, 15000);

        (async () => {
          const line = await fetchLine("/opening");
          if (line) say(line, 5000);
        })();

        return () => {
          pet.removeEventListener("click", onClick);
          pet.removeEventListener("mousedown", onDown);
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          clearTimeout(microTimer);
          clearTimeout(whisperTimer);
        };
      }, [sprite]);

      return react.createElement(
        "div",
        { className: "dsh-gptln-root", ref: rootRef },
        react.createElement(
          "div",
          { className: "dsh-gptln-pet idle", ref: petRef },
          react.createElement("div", { className: "sprite" },
            react.createElement("div", { className: "sprite-inner", ref: spriteInnerRef })
          ),
          react.createElement("div", { className: "dsh-gptln-bubble", ref: bubbleRef })
        )
      );
    }

    return PetComponent;
  }

  // ===== factory：对齐 dsh-pet 的模块加载契约 =====
  function makeFactory() {
    return (require) => {
      const name = "gptln";
      const inject = ["slots"];

      function apply(ctx) {
        // 白龙娘已改由「桌面 Helper（独立透明窗口）」承载（见 runtime/electron-helper/）。
        // 这里不再往 DSH 界面的 shell.overlay 插槽挂渲染，避免出现两个白龙娘。
        // 保留本 client 插件注册，仅用于声明 DSH client 插件身份（无 UI 副作用）。
        console.info("[dsh-gptln] client 插件已注册；白龙娘由桌面 Helper 独立窗口承载");
      }

      return { apply, inject, name };
    };
  }

  // 注册到 DSH 模块加载器
  if (typeof window.__ModuleLoader__ !== "undefined" && window.__ModuleLoader__.load) {
    window.__ModuleLoader__.load({
      id: "dsh-gptln",
      factory: makeFactory(),
    });
  } else {
    console.warn("[dsh-gptln] 未找到 window.__ModuleLoader__，无法注册 client 插件");
  }
})();
