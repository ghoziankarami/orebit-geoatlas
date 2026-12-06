# Orebit GeoAtlas MCP

Local stdio MCP server for Indonesian regional geology: eight regions, unit search, point and bounding-box lookup, and age/lithology classification. Every unit carries a confidence flag (`curated`, `auto` or `flagged`). Needs [uv](https://docs.astral.sh/uv/); no clone, no paths, no API key.

New to MCP? Follow the [step-by-step tutorial](https://orebit.id/mcp.html) (English and Bahasa Indonesia).

Claude Code:

```bash
claude mcp add --scope user orebit-geoatlas -- uvx orebit-geoatlas-mcp
```

Claude Desktop, Cursor and other JSON clients:

```json
{ "mcpServers": { "orebit-geoatlas": { "command": "uvx", "args": ["orebit-geoatlas-mcp"] } } }
```

Check that it works: run `claude mcp list` and look for `orebit-geoatlas` as connected, then ask:

> Use orebit-geoatlas to look up point -2.10, 106.10 and tell me the recommended UTM zone.

A good answer says UTM 48S (EPSG:32748), Bangka Belitung region, with candidate units such as Formasi Ranggam and granite. Candidates are a screening list; confirm the unit on the map sheet.

Code is GPL-3.0-only. The bundled geological tables derive from third-party sources and keep their own terms: attribute the source, do not sell the data. See `THIRD_PARTY_NOTICES.md`. This is not an official geological map and not a Mineral Resource or Reserve statement.
