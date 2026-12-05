// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
// Landing page: Indonesian text lives in the HTML, English in data-en; the toggle swaps them,
// plus interactive copy-paste MCP config generator for Antigravity (agy), Claude, Cursor, and Codex.
const KEY = "geoatlas.lang";
const nodes = [...document.querySelectorAll<HTMLElement>("[data-en]")];
nodes.forEach((n) => (n.dataset.id = n.textContent?.trim() ?? ""));
const btn = document.getElementById("langBtn") as HTMLButtonElement;

type Lang = "id" | "en";
type McpScope = "suite" | "geoatlas";
type McpHarness = "agy" | "claude-desktop" | "claude-code" | "codex";

let activeScope: McpScope = "geoatlas";
let activeHarness: McpHarness = "agy";

const FILE_HINTS: Record<McpHarness, { id: string; en: string }> = {
  agy: {
    id: "Simpan di ~/.gemini/antigravity/mcp_config.json, .cursor/mcp.json, atau ~/.codeium/windsurf/mcp_config.json",
    en: "Save in ~/.gemini/antigravity/mcp_config.json, .cursor/mcp.json, or ~/.codeium/windsurf/mcp_config.json",
  },
  "claude-desktop": {
    id: "Simpan di claude_desktop_config.json (macOS: ~/Library/Application Support/Claude/claude_desktop_config.json)",
    en: "Save in claude_desktop_config.json (macOS: ~/Library/Application Support/Claude/claude_desktop_config.json)",
  },
  "claude-code": {
    id: "Jalankan langsung di terminal untuk mendaftarkan MCP ke Claude Code CLI",
    en: "Run directly in your terminal to register MCP servers in Claude Code CLI",
  },
  codex: {
    id: "Tambahkan ke ~/.codex/config.toml untuk OpenAI Codex CLI",
    en: "Append to ~/.codex/config.toml for OpenAI Codex CLI",
  },
};

function buildMcpSnippet(scope: McpScope, harness: McpHarness): string {
  if (harness === "agy") {
    const servers: Record<string, unknown> = {
      "orebit-geoatlas": {
        command: "python3",
        args: ["/path/to/orebit-geoatlas/pipeline/mcp_server.py"],
      },
    };
    if (scope === "suite") {
      servers["orebit-geosuite"] = {
        serverUrl: "http://127.0.0.1:8787/mcp",
        headers: { Authorization: "Bearer <GEOSUITE_LOCAL_MCP_TOKEN>" },
      };
      servers["orebit-pitopt"] = {
        command: "/path/to/pitopt/.venv/bin/python",
        args: ["-m", "pitopt.mcp_server"],
      };
    }
    return JSON.stringify({ mcpServers: servers }, null, 2);
  }

  if (harness === "claude-desktop") {
    const servers: Record<string, unknown> = {
      "orebit-geoatlas": {
        command: "python3",
        args: ["/path/to/orebit-geoatlas/pipeline/mcp_server.py"],
      },
    };
    if (scope === "suite") {
      servers["orebit-pitopt"] = {
        command: "/path/to/pitopt/.venv/bin/python",
        args: ["-m", "pitopt.mcp_server"],
      };
      servers["orebit-geosuite"] = {
        command: "npx",
        args: [
          "-y",
          "mcp-remote",
          "http://127.0.0.1:8787/mcp",
          "--header",
          "Authorization: Bearer <GEOSUITE_LOCAL_MCP_TOKEN>",
        ],
      };
    }
    return JSON.stringify({ mcpServers: servers }, null, 2);
  }

  if (harness === "claude-code") {
    const lines = [
      "# 1. Orebit GeoAtlas (regional geology 8 wilayah + UTM handoff)",
      "claude mcp add orebit-geoatlas -- python3 /path/to/orebit-geoatlas/pipeline/mcp_server.py",
    ];
    if (scope === "suite") {
      lines.push(
        "",
        "# 2. Orebit GeoSuite / Desktop (loopback HTTP bridge dari Preferences -> Local MCP)",
        'claude mcp add --transport http orebit-geosuite http://127.0.0.1:8787/mcp --header "Authorization: Bearer <GEOSUITE_LOCAL_MCP_TOKEN>"',
        "",
        "# 3. Orebit PitOpt (optimasi pit shell & penjadwalan cadangan)",
        "claude mcp add orebit-pitopt -- /path/to/pitopt/.venv/bin/python -m pitopt.mcp_server",
      );
    }
    return lines.join("\n");
  }

  // OpenAI Codex CLI (~/.codex/config.toml)
  const toml = [
    "[mcp_servers.orebit_geoatlas]",
    'command = "python3"',
    'args = ["/path/to/orebit-geoatlas/pipeline/mcp_server.py"]',
  ];
  if (scope === "suite") {
    toml.push(
      "",
      "[mcp_servers.orebit_geosuite]",
      'url = "http://127.0.0.1:8787/mcp"',
      'http_headers = { Authorization = "Bearer <GEOSUITE_LOCAL_MCP_TOKEN>" }',
      "",
      "[mcp_servers.orebit_pitopt]",
      'command = "/path/to/pitopt/.venv/bin/python"',
      'args = ["-m", "pitopt.mcp_server"]',
    );
  }
  return toml.join("\n");
}

let saved: string | null = null;
try {
  saved = localStorage.getItem(KEY);
} catch {
  saved = null;
}
let lang: Lang = saved === "en" || saved === "id" ? saved : navigator.language.startsWith("id") ? "id" : "en";

const codeEl = document.getElementById("mcpCode");
const hintEl = document.getElementById("mcpFileHint");
const copyBtn = document.getElementById("mcpCopyBtn") as HTMLButtonElement | null;

function renderMcp(): void {
  if (codeEl) codeEl.textContent = buildMcpSnippet(activeScope, activeHarness);
  if (hintEl) hintEl.textContent = FILE_HINTS[activeHarness][lang];
  document.querySelectorAll<HTMLButtonElement>("#mcpScopeTabs button").forEach((b) => {
    b.setAttribute("aria-selected", String(b.dataset.scope === activeScope));
  });
  document.querySelectorAll<HTMLButtonElement>("#mcpHarnessTabs button").forEach((b) => {
    b.setAttribute("aria-selected", String(b.dataset.harness === activeHarness));
  });
}

function apply(nextLang: Lang): void {
  document.documentElement.lang = nextLang;
  nodes.forEach((n) => (n.textContent = (nextLang === "en" ? n.dataset.en : n.dataset.id) ?? ""));
  btn.textContent = nextLang === "en" ? "ID" : "EN";
  renderMcp();
  try {
    localStorage.setItem(KEY, nextLang);
  } catch {
    /* storage blocked: language just isn't remembered */
  }
}

document.querySelectorAll<HTMLButtonElement>("#mcpScopeTabs button").forEach((b) => {
  b.addEventListener("click", () => {
    activeScope = b.dataset.scope === "geoatlas" ? "geoatlas" : "suite";
    renderMcp();
  });
});

document.querySelectorAll<HTMLButtonElement>("#mcpHarnessTabs button").forEach((b) => {
  b.addEventListener("click", () => {
    const h = b.dataset.harness as McpHarness;
    if (h in FILE_HINTS) {
      activeHarness = h;
      renderMcp();
    }
  });
});

copyBtn?.addEventListener("click", async () => {
  const txt = codeEl?.textContent || "";
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    copyBtn.textContent = lang === "en" ? "Copied ✓" : "Tersalin ✓";
    window.setTimeout(() => {
      copyBtn.textContent = (lang === "en" ? copyBtn.dataset.en : copyBtn.dataset.id) ?? "Copy";
    }, 1800);
  } catch {
    // ignore clipboard refusal
  }
});

apply(lang);
btn.addEventListener("click", () => {
  lang = lang === "en" ? "id" : "en";
  apply(lang);
});
