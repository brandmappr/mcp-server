#!/usr/bin/env node
/**
 * Data-only BrandMappr MCP server: check coverage, estimate a CSV purchase,
 * and retrieve BrandMappr location data.
 * API responses are passed through, including response-level provenance when
 * supplied. Missing evidence is never filled in by this server.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API_ORIGIN = 'https://api.brandmappr.com';
const LOCATIONS_URL = `${API_ORIGIN}/api/v1/locations`;
const BRAND_SUMMARY_URL = `${API_ORIGIN}/api/v1/brands/summary`;
const ADHOC_QUOTE_URL = `${API_ORIGIN}/api/v1/adhoc/quote`;

function getApiKey(): string {
  const key = process.env.BRANDMAP_API_KEY?.trim();
  if (!key) {
    throw new Error('Set BRANDMAP_API_KEY to an active BrandMappr API key.');
  }
  return key;
}

function authenticatedGet(url: URL): Promise<Response> {
  return fetch(url, {
    method: 'GET',
    headers: { 'x-api-key': getApiKey() },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
}

// Shared input validation

/** Location queries support a radius of up to 100 km. */
const MAX_RADIUS_KM = 100;

const isoAlpha2 = z
  .string()
  .regex(/^[A-Z]{2}$/, 'must be a 2-letter ISO 3166-1 alpha-2 code (e.g. "US", "GB")');

// Server setup

const server = new McpServer({
  name: 'brandmap',
  version: '1.5.1',
});

// Coverage lookup

server.registerTool(
  'check_brand_coverage',
  {
    description:
      'Do you have location data for this brand? Check dataset coverage, recorded ' +
      'location count, last-updated value, and a sample of up to five rows. An active API key ' +
      'is required. Coverage varies by brand and geography; the dataset count is not a ' +
      'verified worldwide store total, and a sample is not a census. Null means ' +
      'unknown, not zero. Passes through any response-level provenance supplied by ' +
      'the API; missing provenance is not proof of corroboration. Use before ' +
      'estimate_brand_csv_cost or find_brand_locations. A missing brand does not ' +
      'mean the brand has no stores. A last-updated value is not a verification date.',
    inputSchema: {
      brand: z.string().describe('Brand name to look up (e.g. "Starbucks")'),
    },
  },
  async ({ brand }) => {
    const url = new URL(BRAND_SUMMARY_URL);
    url.searchParams.set('brand', brand);
    const res = await authenticatedGet(url);
    const data = await res.json();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
      isError: !res.ok,
    };
  },
);

// CSV price estimate

server.registerTool(
  'estimate_brand_csv_cost',
  {
    description:
      'What would a CSV of this brand\'s locations cost? Get a one-time purchase ' +
      'quote, dataset count, and sample preview, optionally filtered by country. ' +
      'Requires an active API key. The quote shows the price before checkout. ' +
      'Coverage varies by brand and geography; the quoted dataset count ' +
      'does not establish the brand\'s total store count, and a sample is not a ' +
      'census. Null means unknown, not zero, including counts, dates, and prices. ' +
      'Passes through any response-level provenance supplied by the API; missing ' +
      'provenance is not proof of corroboration. Purchase separately on brandmappr.com.',
    inputSchema: {
      brand: z.string().describe('Brand name to quote (e.g. "Starbucks")'),
      country: isoAlpha2.optional().describe('Optional ISO-2 country filter (scopes the quote to one country)'),
    },
  },
  async ({ brand, country }) => {
    const url = new URL(ADHOC_QUOTE_URL);
    url.searchParams.set('brand', brand);
    if (country) url.searchParams.set('country', country);
    const res = await authenticatedGet(url);
    const data = await res.json();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
      isError: !res.ok,
    };
  },
);

// Location retrieval (data-enabled key)

server.registerTool(
  'find_brand_locations',
  {
    description:
      'Where are this brand\'s locations in a country, state, city, postcode, or ' +
      'city radius? Retrieve matching dataset rows as JSON or GeoJSON. Requires ' +
      'locations:read and data access. Trial, credits, and metered keys receive ' +
      '403 DATA_ACCESS_FORBIDDEN. For a one-time CSV purchase use estimate_brand_csv_cost. ' +
      'Coverage varies by brand and geography. The response is a snapshot of matching ' +
      'dataset rows, not a census of every real-world store; a sample is not a census. ' +
      'Null means unknown, not zero, including counts, coordinates, and dates. ' +
      'The API applies BrandMappr’s data-quality and review rules to select eligible locations. ' +
      'Passes through the full API response, including any response-level provenance ' +
      'block and attribution. Preserve that evidence and reproduce attribution.text ' +
      'when displaying or exporting data. Missing provenance is not proof of ' +
      'corroboration; per-row confidence and source metadata are internal. ' +
      'Location fields are brand, name, address, lat, lng, city, state, country, ' +
      'postcode, phone, and last_updated. There is no pagination, per-row ID, or ' +
      'incremental sync; filter geographically to keep snapshots manageable. ' +
      'last_updated records loading into the catalog, not store verification.',
    inputSchema: {
      brand: z.string().describe('Brand name to fetch locations for'),
      country: isoAlpha2
        .optional()
        .describe(
          'Uppercase two-letter ISO country code, such as US or TW. Subdivision ' +
            'codes are rejected locally; use country US and state CA for California.',
        ),
      state: z.string().optional().describe('Filter by state/province code'),
      city: z.string().optional().describe('Filter by city (case-insensitive)'),
      postcode: z.string().optional().describe('Filter by postcode (exact match)'),
      radius_km: z
        .number()
        .positive()
        .max(MAX_RADIUS_KM)
        .optional()
        .describe(
          `Radius around the named city in km (requires city). Maximum ${MAX_RADIUS_KM}, a larger ` +
            'value is refused, never clamped. For a wider area filter by country or state instead.',
        ),
      format: z.enum(['json', 'geojson']).optional().describe('Response format (default: json). For CSV use estimate_brand_csv_cost.'),
      storefront_type: z
        .enum(['full_retail', 'small_format', 'pickup', 'studio', 'other'])
        .optional()
        .describe(
          'Filter rows by storefront type. Useful when a brand operates a mix ' +
            '(e.g. full IKEA stores vs IKEA Planning Studios).',
        ),
    },
  },
  async (args) => {
    const url = new URL(LOCATIONS_URL);
    url.searchParams.set('brand', args.brand);
    if (args.country) url.searchParams.set('country', args.country);
    if (args.state) url.searchParams.set('state', args.state);
    if (args.city) url.searchParams.set('city', args.city);
    if (args.postcode) url.searchParams.set('postcode', args.postcode);
    if (args.radius_km !== undefined) url.searchParams.set('radius_km', String(args.radius_km));
    if (args.storefront_type) url.searchParams.set('storefront_type', args.storefront_type);
    if (args.format) url.searchParams.set('format', args.format);

    const res = await authenticatedGet(url);

    const text = await res.text();
    return {
      content: [{ type: 'text' as const, text }],
      isError: !res.ok,
    };
  },
);

// Start

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('BrandMappr data MCP server running on stdio');
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
