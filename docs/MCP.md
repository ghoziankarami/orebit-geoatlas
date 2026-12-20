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

Code is AAGPL-3.0-only. The bundled geological tables derive from third-party sources and keep their own terms: attribute the source, do not sell the data. See `THIRD_PARTY_NOTICES.md`. This is not an official geological map and not a Mineral Resource or Reserve statement.

## Try the Lamonto example

No GeoAtlas desktop application is required. Ask for `point_geology_lookup` at latitude -3.9910417, longitude 122.0352402. Expect UTM 51S (EPSG:32751). Verify the candidates on the [map](https://atlas.orebit.id/app/).

Check `tools/list` before requesting attachments. In builds with export support, ask “Use plot_capture and report_sharePdf at the same coordinates.” Both take `{"lat":-3.9910417,"lon":122.0352402}`. They count candidate bounding boxes by lithology across the whole result, including rows outside the first page. They do not measure area or confirm the rock at the point.

The PNG arrives as MCP image content and the PDF as an embedded resource. A client may show a link or require saving the attachment. For source installs, install Matplotlib from the project requirements. See the [three-app walkthrough](https://orebit.id/mcp.html#lamonto).

### Compare the same chart across Orebit clients

Select a server listing `plot_custom`. Use this example with the three largest Lamonto candidate counts from GeoAtlas.

```json
{"title":"Lamonto","type":"bar","x":["siliciclastic","carbonate","unconsolidated"],"y":[15,3,3]}
```

The result is PNG image content. Use equal-length arrays of up to 500 values. Other chart types are `line` and `scatter`. Optional fields are `xLabel`, `yLabel`, `y2` and `y2Label`. The optional second series must have the same length as `x`.
