# Orebit GeoAtlas MCP

Local stdio MCP server for Indonesian regional geology: eight regions, unit search, point and bounding-box lookup, and age/lithology classification. Every unit carries a confidence flag (`curated`, `auto` or `flagged`). Needs [uv](https://docs.astral.sh/uv/); no clone, no paths, no API key.

Claude Code:

```bash
claude mcp add orebit-geoatlas -- uvx orebit-geoatlas-mcp
```

Claude Desktop, Cursor and other JSON clients:

```json
{ "mcpServers": { "orebit-geoatlas": { "command": "uvx", "args": ["orebit-geoatlas-mcp"] } } }
```

Code is GPL-3.0-only. The bundled geological tables derive from third-party sources and keep their own terms: attribute the source, do not sell the data. See `THIRD_PARTY_NOTICES.md`. This is not an official geological map and not a Mineral Resource or Reserve statement.
