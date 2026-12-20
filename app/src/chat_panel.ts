// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
/**
 * Optional user-endpoint AI Chat drawer (`window.GeoAtlasChat` & `window.OrebitChat`):
 * - Zero network calls at boot before user configures or connects a provider
 * - 1-click OpenRouter Free AI (OAuth PKCE S256) with automatic localStorage persistence
 * - Presets for Ollama, LM Studio, OpenAI, OpenRouter, and Custom OpenAI-compatible endpoints
 * - Zero confusing checkboxes: once connected, ready to chat across reloads until disconnected
 * - Multi-turn tool calling directly via `window.GeoAtlasCommands` (`window.OrebitCommands`)
 * - Multimodal outcrop/rock image attachments (PNG/JPEG/WebP, max 3 × 4 MB)
 * - Strict DOM element construction only (zero HTML injection sinks)
 */
import { t, type Key } from "./i18n";

const KEY_ENABLED = "geoatlas.aiChat.enabled.v1";
const KEY_ENDPOINT = "geoatlas.aiChat.endpoint.v1";
const KEY_MODEL = "geoatlas.aiChat.model.v1";
const KEY_APIKEY = "geoatlas.aiChat.apiKey.v2";
const KEY_OPENROUTER_KEY = "geoatlas.aiChat.openrouterKey.v2";
const KEY_REOPEN = "geoatlas.aiChat.reopenOnce.v1";
const KEY_PKCE_VERIFIER = "geoatlas.aiChat.pkceVerifier.v1";

export const OPENROUTER_ORIGIN = "https://openrouter.ai";
export const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
export const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
export const OPENROUTER_FREE_MODEL = "openrouter/free";

const MAX_TOOL_TURNS = 8;
const MAX_HISTORY = 10;
const MAX_IMG_BYTES = 4 * 1024 * 1024;
const MAX_IMGS = 3;

export interface ChatPreset {
  id: string;
  label: string;
  endpoint: string;
  model: string;
}

export const PRESETS: readonly ChatPreset[] = [
  { id: "openrouter", label: "OpenRouter (Free)", endpoint: OPENROUTER_ENDPOINT, model: OPENROUTER_FREE_MODEL },
  { id: "ollama", label: "Ollama", endpoint: "http://127.0.0.1:11434/v1/chat/completions", model: "qwen2.5:7b" },
  { id: "lmstudio", label: "LM Studio", endpoint: "http://127.0.0.1:1234/v1/chat/completions", model: "local-model" },
  { id: "openai", label: "OpenAI", endpoint: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" },
];

export const PROMPT_CHIP_KEYS: readonly Key[] = [
  "aiChatChip1",
  "aiChatChip2",
  "aiChatChip3",
  "aiChatChip4",
];

export interface EndpointCheck {
  ok: boolean;
  empty: boolean;
  reason?: string;
  href?: string;
  origin?: string;
  isLoopback?: boolean;
}

export function validateEndpointUrl(raw: string): EndpointCheck {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { ok: false, empty: true, reason: "" };
  const invalidMsg = () => t("aiChatInvalidUrl");
  if (/[\s;,*'"\\]/.test(trimmed)) {
    return { ok: false, empty: false, reason: invalidMsg() };
  }
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return { ok: false, empty: false, reason: invalidMsg() };
  }
  if (u.username || u.password || !u.origin || u.origin === "null" || /[\s;,*'"\\]/.test(u.origin)) {
    return { ok: false, empty: false, reason: invalidMsg() };
  }
  const isHttps = u.protocol === "https:";
  const isLoopbackHttp = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  if (!isHttps && !isLoopbackHttp) {
    return { ok: false, empty: false, reason: invalidMsg() };
  }
  u.pathname = u.pathname.replace(/\/v1\/?$/, "/v1/chat/completions");
  return { ok: true, empty: false, href: u.href, origin: u.origin, isLoopback: isLoopbackHttp };
}

/** Cloud providers that strictly require a Bearer API key (preventing false "Connected" + HTTP 401). */
export function requiresApiKey(check: EndpointCheck): boolean {
  if (!check.ok || check.isLoopback || !check.origin) return false;
  return check.origin === OPENROUTER_ORIGIN || check.origin === "https://api.openai.com";
}

export function isEndpointReady(rawEndpoint: string, apiKey: string, enabledFlag: boolean): boolean {
  if (!enabledFlag) return false;
  const check = validateEndpointUrl(rawEndpoint);
  if (!check.ok) return false;
  if (requiresApiKey(check) && !String(apiKey || "").trim()) return false;
  return true;
}

export function toWireName(name: string): string {
  return String(name || "").replace(/\./g, "_");
}

interface CommandDescriptorLike {
  name: string;
  kind: string;
  title?: string;
  params?: Record<string, { type?: string; description?: string; required?: boolean }>;
}

interface OpenAIToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, Record<string, unknown>>;
      required: string[];
    };
  };
}

export function buildToolsPayload(
  commandsApi?: { list: () => readonly CommandDescriptorLike[] },
): { tools: OpenAIToolDef[]; wireToCmd: Map<string, string> } {
  const api = commandsApi ?? (typeof window !== "undefined" ? window.GeoAtlasCommands : undefined);
  if (!api || typeof api.list !== "function") {
    return { tools: [], wireToCmd: new Map() };
  }
  const wireToCmd = new Map<string, string>();
  const tools: OpenAIToolDef[] = api.list().map((cmd) => {
    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    const params = cmd.params || {};
    for (const [pName, spec] of Object.entries(params)) {
      const prop: Record<string, unknown> = { type: spec.type || "string" };
      if (spec.type === "array") prop.items = { type: "number" };
      if (spec.description) prop.description = spec.description;
      properties[pName] = prop;
      if (spec.required) required.push(pName);
    }
    const wire = toWireName(cmd.name);
    wireToCmd.set(wire, cmd.name);
    return {
      type: "function",
      function: {
        name: wire,
        description: `[${cmd.kind}] ${cmd.title || cmd.name}`,
        parameters: {
          type: "object",
          properties,
          required,
        },
      },
    };
  });
  return { tools, wireToCmd };
}

interface TranscriptItem {
  role: "user" | "model" | "tool-result";
  text?: string;
  toolName?: string;
  ok?: boolean;
  jsonText?: string;
  images?: { name: string; url: string }[];
  mapMutated?: boolean;
}

interface ChatPanelOptions {
  onBeforeOpen?: () => void;
}

export interface GeoAtlasChatApi {
  open: (opener?: HTMLElement | null) => void;
  close: (restoreFocus?: boolean) => void;
  toggle: (opener?: HTMLElement | null) => void;
  minimize: () => void;
  restore: () => void;
  isMinimized: () => boolean;
  isOpen: () => boolean;
  isActive: () => boolean;
  refreshI18n: () => void;
}

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function lsSet(k: string, v: string): void {
  try {
    localStorage.setItem(k, v);
  } catch {
    // ignore storage errors
  }
}

function lsRemove(k: string): void {
  try {
    localStorage.removeItem(k);
  } catch {
    // ignore storage errors
  }
}

function trVars(key: Key, vars?: Record<string, string>): string {
  let out: string = t(key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll("{" + k + "}", v);
    }
  }
  return out;
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = base64Url(raw);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined> | null,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "className") node.className = String(v);
      else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, String(v));
    }
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function appendInline(parent: HTMLElement, text: string): void {
  const rx = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text))) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    const k = tok.startsWith("**") ? 2 : 1;
    const node = document.createElement(k === 2 ? "strong" : tok[0] === "*" ? "em" : "code");
    node.textContent = tok.slice(k, -k);
    parent.appendChild(node);
    last = rx.lastIndex;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

export function renderMarkdown(text: string): HTMLDivElement {
  const root = el("div", { className: "ai-chat-md" });
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const isTbl = (j: number) =>
    j + 1 < lines.length &&
    /^\|.*\|$/.test(lines[j].trim()) &&
    /^\|[\s:|-]+\|$/.test(lines[j + 1].trim());
  const cells = (r: string) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

  for (let i = 0; i < lines.length;) {
    const ln = lines[i];
    const trm = ln.trim();
    if (!trm) {
      i++;
      continue;
    }
    if (trm.startsWith("```")) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) codeLines.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = document.createElement("pre");
      const cd = document.createElement("code");
      cd.textContent = codeLines.join("\n");
      pre.appendChild(cd);
      root.appendChild(pre);
      continue;
    }
    if (isTbl(i)) {
      const tbl = el("table", { className: "ai-chat-tbl" });
      const thd = document.createElement("thead");
      const thr = document.createElement("tr");
      const tbd = document.createElement("tbody");
      const wrap = el("div", { className: "ai-chat-tbl-wrap" });
      for (const h of cells(lines[i])) {
        const th = document.createElement("th");
        appendInline(th, h);
        thr.appendChild(th);
      }
      thd.appendChild(thr);
      tbl.append(thd, tbd);
      i += 2;
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        const rowEl = document.createElement("tr");
        for (const v of cells(lines[i++])) {
          const td = document.createElement("td");
          appendInline(td, v);
          rowEl.appendChild(td);
        }
        tbd.appendChild(rowEl);
      }
      wrap.appendChild(tbl);
      root.appendChild(wrap);
      continue;
    }
    const hm = ln.match(/^#{1,4}\s+(.+)$/);
    const ulm = !hm && /^[-*]\s+/.test(ln);
    const olm = !hm && !ulm && /^\d+\.\s+/.test(ln);
    if (hm) {
      const h = document.createElement("h4");
      appendInline(h, hm[1].trim());
      root.appendChild(h);
      i++;
      continue;
    }
    if (ulm || olm) {
      const lst = document.createElement(ulm ? "ul" : "ol");
      const rx = ulm ? /^[-*]\s+/ : /^\d+\.\s+/;
      while (i < lines.length && rx.test(lines[i])) {
        const li = document.createElement("li");
        appendInline(li, lines[i++].replace(rx, ""));
        lst.appendChild(li);
      }
      root.appendChild(lst);
      continue;
    }
    const p = document.createElement("p");
    let first = true;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !/^(#{1,4}\s+|[-*]\s+|\d+\.\s+)/.test(lines[i]) &&
      !isTbl(i)
    ) {
      if (!first) p.appendChild(document.createElement("br"));
      appendInline(p, lines[i++]);
      first = false;
    }
    root.appendChild(p);
  }
  return root;
}

export function initGeoAtlasChat(opts: ChatPanelOptions = {}): GeoAtlasChatApi {
  // Legacy keys were not origin-bound. Never infer a provider from the last URL.
  lsRemove("geoatlas.aiChat.apiKey.v1");
  lsRemove("geoatlas.aiChat.openrouterKey.v1");
  const initialEndpoint = lsGet(KEY_ENDPOINT) || "";
  let keyOrigin = validateEndpointUrl(initialEndpoint).origin;
  function readKey(origin?: string): string {
    if (!origin) return "";
    if (origin === OPENROUTER_ORIGIN) return lsGet(KEY_OPENROUTER_KEY) || "";
    try {
      const entry = JSON.parse(lsGet(KEY_APIKEY) || "null");
      return entry?.origin === origin && typeof entry.key === "string" ? entry.key : "";
    } catch { return ""; }
  }
  let savedApiKey = readKey(keyOrigin);

  let customMode = false;
  let isOpen = false;
  let isMinimized = false;
  let isSending = false;
  let openerEl: HTMLElement | null = null;
  let pkceStatusMsg = "";
  const transcript: TranscriptItem[] = [];
  const history: { role: "user" | "assistant"; content: string }[] = [];
  let pendingImages: { name: string; url: string }[] = [];

  interface ChatUi {
    panel: HTMLElement;
    titleEl: HTMLHeadingElement;
    statusBadge: HTMLSpanElement;
    clearBtn: HTMLButtonElement;
    disableBtn: HTMLButtonElement;
    minBtn: HTMLButtonElement;
    closeBtn: HTMLButtonElement;
    configDetails: HTMLDetailsElement;
    configSummary: HTMLElement;
    freeTitle: HTMLElement;
    freeDesc: HTMLParagraphElement;
    freeBtn: HTMLButtonElement;
    freeStatus: HTMLParagraphElement;
    presetsLabel: HTMLSpanElement;
    presetBtns: { spec: ChatPreset; btn: HTMLButtonElement }[];
    customBtn: HTMLButtonElement;
    customHint: HTMLParagraphElement;
    endpointLabel: HTMLSpanElement;
    endpointInput: HTMLInputElement;
    modelLabel: HTMLSpanElement;
    modelInput: HTMLInputElement;
    apiKeyLabel: HTMLSpanElement;
    apiKeyInput: HTMLInputElement;
    privacyNote: HTMLParagraphElement;
    configErr: HTMLParagraphElement;
    banner: HTMLDivElement;
    bannerText: HTMLSpanElement;
    messagesBox: HTMLDivElement;
    attachBar: HTMLDivElement;
    fileInput: HTMLInputElement;
    attachBtn: HTMLButtonElement;
    inputLabel: HTMLLabelElement;
    promptInput: HTMLTextAreaElement;
    sendBtn: HTMLButtonElement;
  }

  let ui: ChatUi | null = null;

  function currentEndpointRaw(): string {
    return ui ? ui.endpointInput.value : (lsGet(KEY_ENDPOINT) || "");
  }

  function isChatActive(): boolean {
    return isEndpointReady(currentEndpointRaw(), savedApiKey, lsGet(KEY_ENABLED) === "1");
  }

  function syncTriggerBtns(): void {
    const active = isChatActive();
    for (const id of ["aiChatBtn", "aiChatMobileBtn"]) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    }
  }

  function persistKey(keyVal: string, endpointVal: string): void {
    keyOrigin = validateEndpointUrl(endpointVal).origin;
    savedApiKey = keyOrigin ? keyVal.trim() : "";
    const router = keyOrigin === OPENROUTER_ORIGIN;
    const slot = router ? KEY_OPENROUTER_KEY : KEY_APIKEY;
    if (!savedApiKey) lsRemove(slot);
    else lsSet(slot, router ? savedApiKey : JSON.stringify({ origin: keyOrigin, key: savedApiKey }));
  }

  function renderAttachments(): void {
    if (!ui) return;
    const bar = ui.attachBar;
    bar.replaceChildren();
    bar.hidden = pendingImages.length === 0;
    pendingImages.forEach((im, idx) => {
      const chip = el("span", { className: "ai-chat-attach-chip" });
      const img = el("img", { className: "ai-chat-thumb", alt: im.name });
      img.src = im.url;
      const rm = el("button", { type: "button", "aria-label": t("aiChatRemoveAttach") }, "×");
      rm.addEventListener("click", () => {
        pendingImages.splice(idx, 1);
        renderAttachments();
        syncUiState();
      });
      chip.append(img, document.createTextNode(im.name), rm);
      bar.appendChild(chip);
    });
  }

  async function handleFileSelect(files: FileList | null): Promise<void> {
    if (!files) return;
    for (const file of Array.from(files)) {
      if (!(/^image\/(png|jpeg|webp)$/i.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name))) continue;
      if (pendingImages.length >= MAX_IMGS || file.size > MAX_IMG_BYTES) continue;
      const url = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(file);
      });
      if (url) pendingImages.push({ name: file.name, url });
    }
    renderAttachments();
    syncUiState();
  }

  function renderMessages(): void {
    if (!ui) return;
    const box = ui.messagesBox;
    box.replaceChildren();
    const ready = isChatActive();

    if (!transcript.length && !isSending) {
      const emptyWrap = el("div", { className: "ai-chat-empty-wrap" });
      emptyWrap.appendChild(
        el("p", { className: "ai-chat-empty" }, ready ? t("aiChatEmptyReady") : t("aiChatEmpty")),
      );
      const chipsLabel = el("span", { className: "ai-chat-label" }, t("aiChatChipsLabel"));
      const chipsRow = el("div", { className: "ai-chat-chip-row" });
      for (const key of PROMPT_CHIP_KEYS) {
        const btn = el("button", { type: "button", className: "ai-chat-chip-btn" }, t(key));
        btn.addEventListener("click", () => {
          if (!ui) return;
          ui.promptInput.value = t(key);
          ui.promptInput.dispatchEvent(new Event("input"));
          if (isChatActive()) {
            ui.promptInput.focus();
          } else {
            ui.configDetails.open = true;
            ui.freeBtn.focus();
            syncUiState();
          }
        });
        chipsRow.appendChild(btn);
      }
      emptyWrap.append(chipsLabel, chipsRow);
      box.appendChild(emptyWrap);
      return;
    }

    for (const item of transcript) {
      const card = el("div", { className: "ai-chat-msg", "data-chat-role": item.role });
      const head = el("div", { className: "ai-chat-msg-head" });
      const badgeText = item.role === "tool-result"
        ? t("aiChatRoleTool")
        : item.role === "model"
          ? t("aiChatRoleModel")
          : t("aiChatRoleUser");
      head.appendChild(el("span", { className: "ai-chat-role-badge" }, badgeText));
      if (item.toolName) {
        const mark = item.ok === true ? " ✓" : item.ok === false ? " ✗" : "";
        head.appendChild(el("span", null, item.toolName + mark));
      }
      card.appendChild(head);
      if (item.images?.length) {
        const tRow = el("div", { className: "ai-chat-msg-thumbs" });
        for (const im of item.images) {
          const img = el("img", { alt: im.name || "image" });
          img.src = im.url;
          tRow.appendChild(img);
        }
        card.appendChild(tRow);
      }
      if (item.text) {
        card.appendChild(
          item.role === "model"
            ? renderMarkdown(item.text)
            : el("p", { className: "ai-chat-msg-body" }, item.text),
        );
      }
      if (item.jsonText) {
        const det = el("details", { className: "ai-chat-json-details" });
        det.append(el("summary", null, "JSON"), el("pre", { className: "ai-chat-msg-json" }, item.jsonText));
        card.appendChild(det);
      }
      if (item.mapMutated) {
        const viewBtn = el("button", { type: "button", className: "ai-chat-view-map-btn" }, t("aiChatViewMap"));
        viewBtn.addEventListener("click", () => minimize());
        card.appendChild(viewBtn);
      }
      box.appendChild(card);
    }
    if (isSending) {
      box.appendChild(el("div", { id: "aiChatThinking", className: "ai-chat-thinking" }, t("aiChatThinking")));
    }
    box.scrollTop = box.scrollHeight;
  }

  function syncUiState(): void {
    if (!ui) return;
    const ready = isChatActive();
    ui.titleEl.textContent = t("aiChatTitle");
    ui.panel.setAttribute("aria-label", t("aiChatPanelLabel"));
    ui.panel.classList.toggle("is-minimized", isMinimized);
    ui.minBtn.textContent = isMinimized ? "▴" : "▾";
    const minLabel = isMinimized ? t("restorePanel") : t("minimizePanel");
    ui.minBtn.setAttribute("aria-label", minLabel);
    ui.minBtn.title = minLabel;
    ui.minBtn.setAttribute("aria-expanded", String(!isMinimized));
    ui.closeBtn.setAttribute("aria-label", t("close"));
    ui.clearBtn.textContent = t("aiChatClear");
    ui.clearBtn.hidden = !transcript.length || isMinimized;
    ui.disableBtn.textContent = t("aiChatDisable");
    ui.disableBtn.hidden = (!ready && !lsGet(KEY_ENABLED) && !savedApiKey) || isMinimized;
    ui.statusBadge.textContent = ready ? t("aiChatStatusOn") : t("aiChatStatusOff");
    ui.statusBadge.className = "ai-chat-badge" + (ready ? " on" : "");

    ui.configSummary.textContent = t("aiChatConfigSummary");
    ui.freeTitle.textContent = t("aiChatFreeTitle");
    ui.freeDesc.textContent = t("aiChatFreeDesc");
    ui.freeBtn.textContent = t("aiChatFreeBtn");
    ui.freeStatus.textContent = pkceStatusMsg;
    ui.freeStatus.hidden = !pkceStatusMsg;

    ui.presetsLabel.textContent = t("aiChatPresetsLabel");
    const epVal = ui.endpointInput.value.trim();
    const modVal = ui.modelInput.value.trim();
    const isFixedPreset = PRESETS.some((p) => epVal === p.endpoint && modVal === p.model);
    const isCustomActive = customMode || (!!epVal && !isFixedPreset);
    for (const item of ui.presetBtns) {
      item.btn.classList.toggle("is-active", !customMode && epVal === item.spec.endpoint && modVal === item.spec.model);
    }
    ui.customBtn.textContent = t("aiChatCustom");
    ui.customBtn.classList.toggle("is-active", isCustomActive);
    ui.customHint.textContent = t("aiChatCustomHint");
    ui.customHint.hidden = !isCustomActive;

    ui.endpointLabel.textContent = t("aiChatEndpointLabel");
    ui.modelLabel.textContent = t("aiChatModelLabel");
    ui.apiKeyLabel.textContent = t("aiChatApiKeyLabel");
    ui.apiKeyInput.placeholder = t("aiChatApiKeyPlaceholder");
    ui.privacyNote.textContent = t("aiChatPrivacyNote");

    ui.attachBtn.title = t("aiChatAttach");
    ui.attachBtn.setAttribute("aria-label", t("aiChatAttach"));
    ui.inputLabel.textContent = t("aiChatInputLabel");
    ui.promptInput.placeholder = t("aiChatInputPlaceholder");
    ui.sendBtn.textContent = isSending ? t("aiChatSending") : t("aiChatSend");

    const check = validateEndpointUrl(ui.endpointInput.value);
    ui.apiKeyInput.disabled = !check.ok;
    const displayOrigin = check.ok && check.origin ? check.origin : "—";
    ui.configErr.textContent = (!check.ok && !check.empty && check.reason) ? check.reason : "";
    ui.configErr.hidden = !ui.configErr.textContent;

    if (check.empty) {
      ui.banner.hidden = true;
      ui.banner.className = "ai-chat-banner";
      ui.bannerText.textContent = t("aiChatBannerEmpty");
    } else if (check.ok && requiresApiKey(check) && !savedApiKey) {
      ui.banner.hidden = false;
      ui.banner.className = "ai-chat-banner";
      ui.bannerText.textContent = trVars("aiChatBannerNeedKey", { origin: displayOrigin });
    } else if (ready) {
      ui.banner.hidden = false;
      ui.banner.className = "ai-chat-banner ok";
      ui.bannerText.textContent = trVars("aiChatBannerReady", { origin: displayOrigin });
    } else {
      ui.banner.hidden = true;
    }

    ui.sendBtn.disabled = isSending || !ready;
    renderMessages();
    syncTriggerBtns();
  }

  async function startOpenRouterPkce(): Promise<void> {
    if (!window.crypto?.subtle || typeof location === "undefined" || !/^https?:$/.test(location.protocol)) {
      pkceStatusMsg = t("aiChatPkceProtoErr");
      syncUiState();
      return;
    }
    try {
      const { verifier, challenge } = await generatePkcePair();
      try {
        sessionStorage.setItem(KEY_PKCE_VERIFIER, verifier);
        sessionStorage.setItem(KEY_REOPEN, "1");
      } catch {
        // ignore
      }
      lsSet(KEY_ENABLED, "1");
      lsSet(KEY_ENDPOINT, OPENROUTER_ENDPOINT);
      lsSet(KEY_MODEL, OPENROUTER_FREE_MODEL);
      const callbackUrl = location.origin + location.pathname;
      const authUrl = OPENROUTER_AUTH_URL +
        "?callback_url=" + encodeURIComponent(callbackUrl) +
        "&code_challenge=" + encodeURIComponent(challenge) +
        "&code_challenge_method=S256";
      window.location.assign(authUrl);
    } catch (err) {
      pkceStatusMsg = t("aiChatPkceStartErr") + " " + (err instanceof Error ? err.message : String(err));
      syncUiState();
    }
  }

  async function handlePkceCallback(): Promise<boolean> {
    if (typeof location === "undefined" || !location.search) return false;
    const params = new URLSearchParams(location.search);
    const code = params.get("code");
    if (!code) return false;
    let verifier: string | null = null;
    try {
      verifier = sessionStorage.getItem(KEY_PKCE_VERIFIER);
      sessionStorage.removeItem(KEY_PKCE_VERIFIER);
    } catch {
      // ignore
    }
    params.delete("code");
    const qsStr = params.toString();
    try {
      window.history.replaceState(null, "", location.pathname + (qsStr ? "?" + qsStr : "") + location.hash);
    } catch {
      // ignore
    }
    if (!verifier) return false;
    open(null);
    pkceStatusMsg = t("aiChatPkceExchanging");
    syncUiState();
    try {
      const res = await fetch(OPENROUTER_ORIGIN + "/api/v1/auth/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!data || typeof data.key !== "string" || !data.key.trim()) {
        throw new Error(t("aiChatPkceNoKey"));
      }
      const newKey = data.key.trim();
      lsSet(KEY_ENABLED, "1");
      lsSet(KEY_ENDPOINT, OPENROUTER_ENDPOINT);
      lsSet(KEY_MODEL, OPENROUTER_FREE_MODEL);
      persistKey(newKey, OPENROUTER_ENDPOINT);
      if (ui) {
        ui.endpointInput.value = OPENROUTER_ENDPOINT;
        ui.modelInput.value = OPENROUTER_FREE_MODEL;
        ui.apiKeyInput.value = newKey;
        ui.configDetails.open = false;
      }
      pkceStatusMsg = t("aiChatPkceConnected");
    } catch (err) {
      pkceStatusMsg = t("aiChatPkceFail") + " " + (err instanceof Error ? err.message : String(err));
      if (ui) ui.configDetails.open = true;
    }
    syncUiState();
    return true;
  }

  async function gatherSummaryContext(): Promise<Record<string, unknown>> {
    const api = window.GeoAtlasCommands;
    if (!api || typeof api.run !== "function") return {};
    const out: Record<string, unknown> = {};
    for (const name of ["map.viewport", "units.active", "waypoints.list"]) {
      try {
        out[name] = await api.run(name, {});
      } catch {
        // ignore individual context read failure
      }
    }
    return out;
  }

  async function postCompletions(endpointCheck: EndpointCheck, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const recheck = validateEndpointUrl(endpointCheck.href || "");
    if (!recheck.ok || !recheck.href || recheck.origin !== endpointCheck.origin) {
      throw new Error(t("aiChatInvalidUrl"));
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (recheck.origin !== keyOrigin) throw new Error(t("aiChatInvalidUrl"));
    if (savedApiKey) headers.Authorization = "Bearer " + savedApiKey;
    const res = await fetch(recheck.href, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
    });
    if (!res.ok) {
      const rawBody = await res.text().catch(() => "");
      let detail = rawBody;
      try {
        const parsed = JSON.parse(rawBody);
        detail = parsed?.error?.message || parsed?.message || rawBody;
      } catch {
        // keep rawBody
      }
      detail = String(detail || "").trim().slice(0, 160);
      const err = new Error("HTTP " + res.status + (detail ? ": " + detail : "")) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return (await res.json()) as Record<string, unknown>;
  }

  function pushHistory(role: "user" | "assistant", content: string): void {
    history.push({ role, content });
    while (history.length > MAX_HISTORY) history.shift();
  }

  async function sendMessage(): Promise<void> {
    if (!ui || isSending) return;
    const rawPrompt = ui.promptInput.value.trim();
    const hasImages = pendingImages.length > 0;
    if (!rawPrompt && !hasImages) return;

    const endpointCheck = validateEndpointUrl(ui.endpointInput.value);
    if (!endpointCheck.ok || !isChatActive()) {
      ui.configDetails.open = true;
      syncUiState();
      return;
    }

    ui.configDetails.open = false;
    const prompt = rawPrompt || t("aiChatImageDefaultPrompt");
    const imgs = pendingImages.slice();
    pendingImages = [];
    renderAttachments();
    ui.promptInput.value = "";
    ui.promptInput.style.height = "";
    isSending = true;
    transcript.push({ role: "user", text: prompt, images: imgs.length ? imgs : undefined });
    syncUiState();

    try {
      const model = ui.modelInput.value.trim() || OPENROUTER_FREE_MODEL;
      const { tools, wireToCmd } = buildToolsPayload();
      const summaryContext = await gatherSummaryContext();
      const systemPrompt =
        "You are the interactive Orebit GeoAtlas Indonesian geology assistant (Orebit ecosystem). " +
        "You can inspect and drive the live GeoAtlas map using GeoAtlasCommands tools (underscore wire names: map_viewport, map_jumpRegion, map_setFilter, map_setBasemap, units_search, units_select, units_active, waypoints_list, handoff_bboxPackage). " +
        "Always be honest about data confidence ('curated', 'auto', or 'flagged') and cite verified tool outputs — never invent formation ages, lithologies, or literature conflicts. " +
        "Respond clearly and concisely in the user's language.";

      const userText = prompt + "\n\nActive GeoAtlas context:\n" + JSON.stringify(summaryContext);
      const userContent = imgs.length
        ? [{ type: "text", text: userText }, ...imgs.map((im) => ({ type: "image_url", image_url: { url: im.url } }))]
        : userText;

      const apiMessages: Record<string, unknown>[] = [
        { role: "system", content: systemPrompt },
        ...history.slice(),
        { role: "user", content: userContent },
      ];

      let completed = false;
      let toolsDropped = false;
      let turnMutatedMap = false;
      for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        let data: Record<string, unknown>;
        const payload = (tools.length && !toolsDropped)
          ? { model, messages: apiMessages, tools }
          : { model, messages: apiMessages };
        try {
          data = await postCompletions(endpointCheck, payload);
        } catch (err) {
          const status = (err as { status?: number })?.status;
          if (turn || (status !== 400 && status !== 422)) throw err;
          if (imgs.length) {
            apiMessages[apiMessages.length - 1] = { role: "user", content: userText };
            try {
              data = await postCompletions(
                endpointCheck,
                tools.length ? { model, messages: apiMessages, tools } : { model, messages: apiMessages },
              );
            } catch (err2) {
              const status2 = (err2 as { status?: number })?.status;
              if ((status2 !== 400 && status2 !== 422) || !tools.length) throw err2;
              toolsDropped = true;
              data = await postCompletions(endpointCheck, { model, messages: apiMessages });
            }
          } else {
            toolsDropped = tools.length > 0;
            data = await postCompletions(endpointCheck, { model, messages: apiMessages });
          }
        }

        const choices = Array.isArray(data.choices) ? data.choices : [];
        const msg = (choices[0] as { message?: Record<string, unknown> } | undefined)?.message;
        if (!msg) throw new Error(t("aiChatInvalidResponse"));

        const calls = Array.isArray(msg.tool_calls) ? (msg.tool_calls as Record<string, unknown>[]) : [];
        if (!calls.length) {
          const replyText = String(msg.content || "");
          pushHistory("user", prompt);
          pushHistory("assistant", replyText);
          transcript.push({ role: "model", text: replyText, mapMutated: turnMutatedMap });
          renderMessages();
          completed = true;
          break;
        }

        apiMessages.push({
          role: "assistant",
          content: msg.content || null,
          tool_calls: calls,
        });
        if (msg.content) {
          transcript.push({ role: "model", text: String(msg.content) });
          renderMessages();
        }

        for (const call of calls) {
          const fn = (call.function && typeof call.function === "object")
            ? (call.function as Record<string, unknown>)
            : {};
          const fnName = String(fn.name || "").trim();
          const cmdName = wireToCmd.get(fnName) || fnName;
          let parsedArgs: unknown = {};
          let parseError: { ok: false; error: string } | null = null;
          if (typeof fn.arguments === "string" && fn.arguments.trim()) {
            try {
              parsedArgs = JSON.parse(fn.arguments);
            } catch {
              parseError = { ok: false, error: t("aiChatToolArgInvalid") };
            }
          } else if (fn.arguments && typeof fn.arguments === "object") {
            parsedArgs = fn.arguments;
          }

          let result: { ok: boolean; data?: Record<string, unknown>; error?: string };
          if (parseError) {
            result = parseError;
          } else if (!parsedArgs || typeof parsedArgs !== "object" || Array.isArray(parsedArgs)) {
            result = { ok: false, error: t("aiChatToolArgObject") };
          } else if (!window.GeoAtlasCommands || typeof window.GeoAtlasCommands.run !== "function") {
            result = { ok: false, error: t("aiChatCommandsMissing") };
          } else {
            result = await window.GeoAtlasCommands.run(cmdName, parsedArgs as Record<string, unknown>);
          }

          if (result.ok && ["map.jumpRegion", "map.setFilter", "map.setBasemap", "units.select"].includes(cmdName)) {
            turnMutatedMap = true;
          }
          transcript.push({
            role: "tool-result",
            toolName: cmdName,
            ok: Boolean(result.ok),
            jsonText: JSON.stringify(result, null, 2),
          });
          renderMessages();
          apiMessages.push({
            role: "tool",
            tool_call_id: String(call.id || fnName),
            name: fnName,
            content: JSON.stringify(result),
          });
        }
      }

      if (!completed) {
        transcript.push({ role: "model", text: t("aiChatMaxTurns") });
        renderMessages();
      }
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        if (ui) ui.configDetails.open = true;
        transcript.push({ role: "model", text: t("aiChatAuthFailed") });
      } else {
        const errText = err instanceof Error ? err.message : String(err);
        const corsNote = typeof location !== "undefined" && location.protocol === "https:" ? " " + t("aiChatCorsNote") : "";
        transcript.push({ role: "model", text: t("aiChatReqFailed") + " " + errText + corsNote });
      }
      renderMessages();
    } finally {
      isSending = false;
      syncUiState();
    }
  }

  function ensurePanel(): ChatUi {
    if (ui) return ui;
    const panel = el("aside", {
      id: "aiChatPanel",
      className: "ai-chat-panel",
      role: "complementary",
      hidden: true,
    });

    const head = el("div", { className: "ai-chat-head" });
    const headLeft = el("div", { className: "ai-chat-head-left" });
    const titleEl = el("h2", { id: "aiChatTitle" });
    const statusBadge = el("span", { id: "aiChatStatusBadge", className: "ai-chat-badge" });
    headLeft.append(titleEl, statusBadge);

    const headActions = el("div", { className: "ai-chat-head-actions" });
    const clearBtn = el("button", { type: "button", id: "aiChatClear", className: "ai-chat-mini-btn" });
    const disableBtn = el("button", { type: "button", id: "aiChatDisable", className: "ai-chat-mini-btn" });
    const minBtn = el("button", { type: "button", id: "aiChatMin", className: "ai-chat-close ai-chat-min" }, "▾");
    const closeBtn = el("button", { type: "button", id: "aiChatClose", className: "ai-chat-close" }, "×");
    headActions.append(clearBtn, disableBtn, minBtn, closeBtn);
    head.append(headLeft, headActions);

    const configDetails = el("details", { className: "ai-chat-config", open: !isChatActive() });
    const configSummary = el("summary", { className: "ai-chat-config-summary" });
    const configBody = el("div", { className: "ai-chat-config-body" });

    const freeCard = el("div", { className: "ai-chat-free-card" });
    const freeTitle = el("strong", { className: "ai-chat-free-title" });
    const freeDesc = el("p", { className: "ai-chat-free-desc" });
    const freeBtn = el("button", { type: "button", id: "aiChatFreeBtn", className: "btn primary ai-chat-free-btn" });
    const freeStatus = el("p", { className: "ai-chat-free-status", hidden: true });
    freeCard.append(freeTitle, freeDesc, freeBtn, freeStatus);

    const presetsWrap = el("div", { className: "ai-chat-presets" });
    const presetsLabel = el("span", { className: "ai-chat-label" });
    const presetRow = el("div", { className: "ai-chat-preset-row" });
    const presetBtns = PRESETS.map((spec) => {
      const btn = el("button", { type: "button", className: "ai-chat-preset-btn", "data-preset": spec.id }, spec.label);
      presetRow.appendChild(btn);
      return { spec, btn };
    });
    const customBtn = el("button", { type: "button", className: "ai-chat-preset-btn", "data-preset": "custom" });
    presetRow.appendChild(customBtn);
    const customHint = el("p", { className: "ai-chat-hint", hidden: true });
    const advanced = el("details", { className: "ai-chat-advanced", open: !!initialEndpoint });
    const advancedTitle = el("summary");
    advancedTitle.append(presetsLabel);
    presetsWrap.append(presetRow, customHint);

    const epWrap = el("label", { className: "ai-chat-field" });
    const endpointLabel = el("span", { className: "ai-chat-label" });
    const endpointInput = el("input", {
      type: "url",
      id: "aiChatEndpoint",
      autocomplete: "off",
      placeholder: "http://127.0.0.1:11434/v1/chat/completions",
    });
    endpointInput.value = lsGet(KEY_ENDPOINT) || "";
    epWrap.append(endpointLabel, endpointInput);

    const modWrap = el("label", { className: "ai-chat-field" });
    const modelLabel = el("span", { className: "ai-chat-label" });
    const modelInput = el("input", {
      type: "text",
      id: "aiChatModel",
      autocomplete: "off",
      placeholder: "openrouter/free / qwen2.5:7b / gpt-4o-mini",
    });
    modelInput.value = lsGet(KEY_MODEL) || "";
    modWrap.append(modelLabel, modelInput);

    const keyWrap = el("label", { className: "ai-chat-field" });
    const apiKeyLabel = el("span", { className: "ai-chat-label" });
    const apiKeyInput = el("input", {
      type: "password",
      id: "aiChatApiKey",
      autocomplete: "off",
    });
    apiKeyInput.value = savedApiKey;
    keyWrap.append(apiKeyLabel, apiKeyInput);

    const configErr = el("p", { className: "ai-chat-err", role: "alert", hidden: true });
    const banner = el("div", { className: "ai-chat-banner", hidden: true });
    const bannerText = el("span");
    banner.appendChild(bannerText);
    const privacyNote = el("p", { className: "ai-chat-hint" });

    advanced.append(advancedTitle, presetsWrap, epWrap, modWrap, keyWrap);
    configBody.append(freeCard, advanced, configErr, banner, privacyNote);
    configDetails.append(configSummary, configBody);

    const messagesBox = el("div", { id: "aiChatMessages", className: "ai-chat-messages", "aria-live": "polite" });

    const form = el("form", { className: "ai-chat-form" });
    const attachBar = el("div", { className: "ai-chat-attach-bar", hidden: true });
    const fileInput = el("input", {
      type: "file",
      id: "aiChatFile",
      accept: "image/png,image/jpeg,image/webp",
      multiple: true,
      hidden: true,
    });
    const inputLabel = el("label", { className: "sr-only", for: "aiChatPrompt" });
    const composeRow = el("div", { className: "ai-chat-compose" });
    const attachBtn = el("button", { type: "button", id: "aiChatAttachBtn", className: "ai-chat-attach-btn" }, "📎");
    const promptInput = el("textarea", { id: "aiChatPrompt", rows: "1", maxlength: "4000" });
    const sendBtn = el("button", { type: "submit", id: "aiChatSend", className: "btn primary ai-chat-send" });
    composeRow.append(attachBtn, promptInput, sendBtn);
    form.append(attachBar, fileInput, inputLabel, composeRow);

    panel.append(head, configDetails, messagesBox, form);
    const mapCtrls = document.getElementById("mapControls");
    if (mapCtrls && mapCtrls.parentNode) {
      mapCtrls.parentNode.insertBefore(panel, mapCtrls);
    } else {
      document.body.appendChild(panel);
    }

    // Event wiring
    headLeft.addEventListener("click", () => {
      if (isMinimized) restore();
    });
    minBtn.addEventListener("click", () => {
      if (isMinimized) restore();
      else minimize();
    });
    closeBtn.addEventListener("click", () => close(true));
    clearBtn.addEventListener("click", () => {
      transcript.length = 0;
      history.length = 0;
      syncUiState();
    });
    disableBtn.addEventListener("click", () => {
      lsRemove(KEY_ENABLED);
      lsRemove(KEY_APIKEY);
      lsRemove(KEY_OPENROUTER_KEY);
      savedApiKey = "";
      apiKeyInput.value = "";
      pkceStatusMsg = "";
      configDetails.open = true;
      syncUiState();
    });
    freeBtn.addEventListener("click", () => { void startOpenRouterPkce(); });

    function switchKey(origin?: string): void {
      if (origin === keyOrigin) return;
      keyOrigin = origin;
      savedApiKey = readKey(origin);
      apiKeyInput.value = savedApiKey;
    }

    for (const item of presetBtns) {
      item.btn.addEventListener("click", () => {
        customMode = false;
        endpointInput.value = item.spec.endpoint;
        modelInput.value = item.spec.model;
        lsSet(KEY_ENABLED, "1");
        lsSet(KEY_ENDPOINT, item.spec.endpoint);
        lsSet(KEY_MODEL, item.spec.model);
        switchKey(validateEndpointUrl(item.spec.endpoint).origin);
        syncUiState();
      });
    }
    customBtn.addEventListener("click", () => {
      customMode = true;
      endpointInput.focus();
      syncUiState();
    });

    endpointInput.addEventListener("input", () => {
      const check = validateEndpointUrl(endpointInput.value);
      if (check.ok && check.href) {
        lsSet(KEY_ENABLED, "1");
        lsSet(KEY_ENDPOINT, check.href);
      }
      switchKey(check.origin);
      syncUiState();
    });
    modelInput.addEventListener("input", () => {
      lsSet(KEY_MODEL, modelInput.value.trim());
      syncUiState();
    });
    apiKeyInput.addEventListener("input", () => {
      const val = apiKeyInput.value.trim();
      if (val) lsSet(KEY_ENABLED, "1");
      persistKey(val, endpointInput.value.trim());
      syncUiState();
    });

    attachBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      void handleFileSelect(fileInput.files);
      fileInput.value = "";
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void sendMessage();
    });
    promptInput.addEventListener("input", () => {
      promptInput.style.height = "auto";
      promptInput.style.height = Math.min(84, promptInput.scrollHeight) + "px";
    });
    promptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void sendMessage();
      }
    });

    ui = {
      panel,
      titleEl,
      statusBadge,
      clearBtn,
      disableBtn,
      minBtn,
      closeBtn,
      configDetails,
      configSummary,
      freeTitle,
      freeDesc,
      freeBtn,
      freeStatus,
      presetsLabel,
      presetBtns,
      customBtn,
      customHint,
      endpointLabel,
      endpointInput,
      modelLabel,
      modelInput,
      apiKeyLabel,
      apiKeyInput,
      privacyNote,
      configErr,
      banner,
      bannerText,
      messagesBox,
      attachBar,
      fileInput,
      attachBtn,
      inputLabel,
      promptInput,
      sendBtn,
    };
    syncUiState();
    return ui;
  }

  function minimize(): void {
    if (!ui || !isOpen) return;
    isMinimized = true;
    syncUiState();
  }

  function restore(): void {
    if (!ui || !isOpen) return;
    isMinimized = false;
    syncUiState();
  }

  function open(opener?: HTMLElement | null): void {
    const panelUi = ensurePanel();
    if (opts.onBeforeOpen) opts.onBeforeOpen();
    openerEl = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    isOpen = true;
    isMinimized = false;
    panelUi.panel.hidden = false;
    panelUi.configDetails.open = !isChatActive();
    syncUiState();
    if (window.innerWidth > 760) {
      panelUi.promptInput.focus({ preventScroll: true });
    }
  }

  function close(restoreFocus = false): void {
    if (!ui || !isOpen) return;
    isOpen = false;
    isMinimized = false;
    ui.panel.hidden = true;
    ui.panel.classList.remove("is-minimized");
    syncTriggerBtns();
    if (restoreFocus) {
      const target = (openerEl && openerEl.isConnected)
        ? openerEl
        : (document.getElementById("aiChatMobileBtn")?.offsetParent
          ? document.getElementById("aiChatMobileBtn")
          : document.getElementById("aiChatBtn"));
      if (target && target.isConnected) target.focus({ preventScroll: true });
    }
  }

  function toggle(opener?: HTMLElement | null): void {
    if (isOpen && isMinimized) restore();
    else if (isOpen) close(true);
    else open(opener);
  }

  function refreshI18n(): void {
    if (ui) syncUiState();
    else syncTriggerBtns();
  }

  const api: GeoAtlasChatApi = Object.freeze({
    open,
    close,
    toggle,
    minimize,
    restore,
    isMinimized: () => isMinimized,
    isOpen: () => isOpen,
    isActive: isChatActive,
    refreshI18n,
  });

  if (typeof window !== "undefined") {
    window.GeoAtlasChat = api;
    window.OrebitChat = api;
    let reopen = false;
    try {
      reopen = sessionStorage.getItem(KEY_REOPEN) === "1";
      if (reopen) sessionStorage.removeItem(KEY_REOPEN);
    } catch {
      // ignore
    }
    syncTriggerBtns();
    void handlePkceCallback().then((handled) => {
      if (!handled && reopen && isChatActive()) open(null);
    });
  }

  return api;
}

declare global {
  interface Window {
    GeoAtlasChat?: GeoAtlasChatApi;
    OrebitChat?: GeoAtlasChatApi;
  }
}
