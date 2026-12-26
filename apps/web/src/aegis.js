// Shared with NEST India's static site. See docs/aegis.md for the sync command.
class NestAegis extends HTMLElement {
  disconnectedCallback() { this.pending?.abort(); }

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    const portal = this.hasAttribute("surface");
    const login = this.getAttribute("surface") === "login";
    const select = s => root.querySelector(s);
    root.innerHTML = `
      <style>
        :host{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(18px,env(safe-area-inset-bottom));z-index:10000;color:#102a43;font:15px/1.5 "Segoe UI",system-ui,sans-serif;text-align:left;letter-spacing:normal}
        *{box-sizing:border-box} [hidden]{display:none!important}
        button,input{font:inherit;color:inherit}button,a{cursor:pointer}button{border:0;background:none;padding:0}
        :focus-visible{outline:3px solid #00a9df;outline-offset:2px}
        .launch,header,form,.send,.actions{display:flex;align-items:center;gap:10px}
        .launch,header,.send{background:#102a43;color:white}
        .launch{border-radius:32px;padding:12px 19px 12px 14px;font-weight:650;box-shadow:0 6px 22px #07162940;border:1px solid #87defc}
        svg{width:24px;height:24px;color:#6ce1ff;flex:none}
        section{width:min(383px,calc(100vw - 32px));height:min(580px,calc(100dvh - 42px));max-height:calc(100dvh - 42px);background:white;border-radius:20px;box-shadow:0 15px 55px #07162942;overflow:hidden;display:flex;flex-direction:column;border:1px solid #d3e2ec}
        header{padding:16px;flex:none}header strong{font-size:18px}header small{display:block;color:#c1ddec;font-size:12px}
        header div{flex:1}header button{min-height:34px;min-width:32px;font-size:13px}.close{font-size:24px}
        .log{flex:1;overflow:auto;overscroll-behavior:contain;padding:16px;background:#f5f9fc}
        .message{padding:11px 14px;border-radius:14px 14px 14px 3px;margin-bottom:12px;background:white;border:1px solid #dae7ef;max-width:95%;width:fit-content;white-space:pre-wrap;overflow-wrap:anywhere}
        .user{margin-left:auto;border-radius:14px 14px 3px 14px;background:#135a86;color:white;border:0}
        .typing{display:flex;align-items:center;gap:5px;height:20px;padding-inline:2px}
        .typing span{width:8px;height:8px;border-radius:50%;background:#087da9}
        .typing span:nth-child(2){animation-delay:.14s}
        .typing span:nth-child(3){animation-delay:.28s}
        .actions{flex-wrap:wrap;gap:7px;margin:8px 0 16px}
        .actions>*{background:white;border-radius:12px;padding:7px 10px;border:1px solid #acd8ea;font-size:13px;font-weight:600;color:#075d84;text-decoration:none}
        .actions>*:hover{background:#def5ff}.message small{display:block;margin-top:9px;color:#516a7b;font-size:12px}
        footer{padding:14px;border-top:1px solid #dfebf1}
        input{flex:1;min-width:0;border:1px solid #afc6d4;padding:10px;border-radius:11px;font-size:16px}
        .send{width:43px;height:43px;border-radius:12px;justify-content:center;font-size:22px}button:disabled{opacity:.55;cursor:wait}
        header{background:linear-gradient(115deg,#102a43 28%,#105978)}
        header svg{width:36px;height:36px;filter:drop-shadow(0 0 6px #6ce1ff55)}
        @media(prefers-reduced-motion:no-preference){
          @keyframes openChat{
            from{opacity:0;transform:translateY(16px) scale(.91)}
            to{opacity:1;transform:none}
          }
          @keyframes traceShield{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
          @keyframes greet{from{opacity:0;transform:translateY(9px)}to{opacity:1;transform:none}}
          @keyframes typingWave{
            0%,55%,100%{transform:translateY(2px);opacity:.45}
            27%{transform:translateY(-4px);opacity:1}
          }
          .typing span{animation:typingWave 1.1s ease-in-out infinite}
          section{transform-origin:bottom right;animation:openChat .32s cubic-bezier(.2,.85,.25,1)}
          header svg path{stroke-dasharray:100;animation:traceShield .55s ease-out backwards}
          header svg path+path{animation-delay:.12s}
          .log>.message:first-child{animation:greet .28s .13s ease-out backwards}
          .log>.actions button{animation:greet .24s ease-out backwards;animation-delay:calc(.2s + var(--order) * 45ms)}
          .launch,.actions button,.send{transition:transform .18s ease,background-color .18s ease}
          .launch:hover,.actions button:hover,.send:hover{transform:translateY(-2px)}
        }
        @media(max-width:600px){.launch{padding:12px}.launch span{display:none}}
        :host([surface="portal"]){position:static;flex:none;width:40px;height:40px}
        :host([surface="portal"]) .launch{padding:7px;box-shadow:none;border-radius:10px}
        :host([surface="portal"]) .launch span{display:none}
        :host([surface="portal"]) section{position:fixed;right:16px;top:min(72px,5dvh);max-height:90dvh}
        :host(:not([surface])) :is(button,.actions a){border-radius:0}
        .source-arrow{display:inline-block}
        @media(prefers-reduced-motion:no-preference){
          .source-arrow{transition:transform .22s ease-out}
          a:is(:hover,:focus-visible) .source-arrow{transform:translateX(6px)}
        }
        @media print{:host{display:none}}
      </style>
      <button class="launch" aria-label="Ask Aegis" aria-expanded="false" aria-controls="chat">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2 21 6v6q0 6-9 10Q3 18 3 12V6Z"/><path d="m8 15 4-8 4 8m-7-2h6"/></svg>
        <span>Ask Aegis</span>
      </button>
      <section id="chat" role="dialog" aria-label="Aegis assistance" hidden>
        <header><div><strong>Aegis</strong><small></small></div><button class="clear">Clear chat</button><button class="close" aria-label="Close chat">×</button></header>
        <div class="log" role="log" aria-live="polite" aria-label="Conversation"></div>
        <footer>
          <form><input aria-label="Ask Aegis a question" maxlength="500" placeholder="Ask a question…" autocomplete="off" required><button class="send" aria-label="Send question">↑</button></form>
        </footer>
      </section>`;
    const launch = select(".launch"), panel = select("section"), log = select(".log");
    const input = select("input"), send = select(".send");
    select("header").prepend(select("svg").cloneNode(true));
    select("header small").textContent = portal ? "NEST Workforce assistance" : "NEST India assistance";
    let previous;
    function toggle(open) {
      launch.hidden = open;
      panel.hidden = !open;
      launch.setAttribute("aria-expanded", String(open));
      (open ? input : launch).focus({preventScroll:true});
    }
    launch.onclick = () => toggle(true);
    select(".close").onclick = () => toggle(false);
    root.addEventListener("keydown", e => { if (e.key === "Escape") toggle(false); });

    function add(parent, tag, text, className = "") {
      const el = document.createElement(tag);
      el.className = className;
      el.textContent = text;
      parent.append(el);
      return el;
    }
    function welcome() {
      log.replaceChildren();
      previous = undefined;
      add(log, "div", portal
        ? "I’m Aegis. I can walk you through the portal. I can’t see or change your records."
        : "Welcome to NEST India. I’m Aegis. What would you like to do today?", "message");
      const prompts = login ? ["How do I sign in?", "I forgot my password"] : portal
        ? ["Apply for leave", "Download a payslip", "Payroll guide", "Check attendance", "Raise a ticket"]
        : ["Explore services", "Convert PDFs to Excel", "Get a quote", "Find jobs", "Employee portal"];
      const actions = add(log, "div", "", "actions");
      prompts.forEach((prompt, index) => {
        const button = add(actions, "button", prompt);
        button.style.setProperty("--order", index);
        button.onclick = () => ask(prompt);
      });
    }
    function showSources(parent, sources) {
      const actions = add(parent, "div", "", "actions");
      const linkedPages = new Set();
      for (const source of sources) {
        if (portal) {
          const page = source.id.startsWith("payroll-") ? "Payroll" : source.title;
          const button = [...document.querySelectorAll("[data-aegis-page]")].find(b => b.dataset.aegisPage === page);
          if (linkedPages.has(page)) continue;
          if (button) linkedPages.add(page);
          if (button) add(actions, "button", "Open " + page).onclick = () => {
            if (button.isConnected) { toggle(false); button.click(); }
          };
          else add(actions, "span", source.title);
        } else if (/^[a-z-]+\.html(#[a-z-]+)?$/.test(source.href)) {
          const link = add(actions, "a", source.title + " ");
          link.href = source.href;
          add(link, "span", "→", "source-arrow").setAttribute("aria-hidden", "true");
        }
      }
    }
    const ask = async raw => {
      const question = raw.trim();
      if (!question || this.pending) return;
      input.value = "";
      send.disabled = true;
      add(log, "div", question, "message user");
      const reply = add(log, "div", "", "message");
      const typing = add(reply, "span", "", "typing");
      typing.setAttribute("role", "status");
      typing.setAttribute("aria-label", "Aegis is thinking");
      for (let i = 0; i < 3; i++) add(typing, "span", "");
      log.scrollTop = log.scrollHeight;
      const controller = this.pending = new AbortController();
      try {
        const url = this.getAttribute("endpoint") || window.NestConfig.api + "/api/v1/website/public/aegis";
        const response = await fetch(url, {
          method:"POST", credentials:"omit", headers:{"Content-Type":"application/json"},
          body: JSON.stringify({question, previous}),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
        });
        if (response.status === 429) { reply.textContent = "Please wait a minute before asking again."; return; }
        if (!response.ok) throw Error();
        const {data} = await response.json();
        previous = data.sources[0]?.id;
        reply.textContent = data.answer;
        add(reply, "small", data.mode === "gemini" ? "AI answer based on NEST guidance" : "NEST guidance");
        showSources(reply, data.sources);
      } catch {
        if (controller.signal.aborted) return;
        reply.textContent = "I couldn’t reach the assistant. Try again in a moment.";
        if (!portal) showSources(reply, [{title:"Our services",href:"services.html"},{title:"Contact us",href:"contact.html"}]);
        add(add(reply,"div","","actions"),"button","Retry").onclick = () => ask(question);
      } finally {
        if (this.pending === controller) {
          this.pending = null;
          send.disabled = false;
          log.scrollTop = log.scrollHeight;
        }
      }
    };
    select("form").onsubmit = e => { e.preventDefault(); ask(input.value); };
    select(".clear").onclick = () => {
      this.pending?.abort();
      this.pending = null;
      send.disabled = false;
      input.value = "";
      welcome();
      input.focus();
    };
    welcome();
  }
}
customElements.define("nest-aegis", NestAegis);
