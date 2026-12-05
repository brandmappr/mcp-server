# BrandMappr MCP Server

A local MCP server for BrandMappr's store-location API.

| Tool | Use |
| --- | --- |
| `check_brand_coverage` | Check the dataset count and preview sample locations. |
| `estimate_brand_csv_cost` | See the price and preview for a one-time CSV purchase. |
| `find_brand_locations` | Retrieve addresses and coordinates in JSON or GeoJSON. |

## Set up

Use Node.js 22 or later. Clone this repository, then run:

```sh
npm ci
npm run build
```

Add `BRANDMAP_API_KEY` to a private environment file outside the checkout. Configure your MCP client to launch the server locally over standard input and output.

```json
{
  "mcpServers": {
    "brandmap": {
      "command": "node",
      "args": [
        "--env-file=/absolute/path/to/credentials.env",
        "/absolute/path/to/mcp-server/dist/index.js"
      ]
    }
  }
}
```

All tool requests use the key. Location retrieval requires the `locations:read` scope and data access. Preserve the attribution returned by the API when displaying or exporting location data. [API docs](https://docs.brandmappr.com/)

MIT license.
