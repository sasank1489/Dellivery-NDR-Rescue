/**
 * Small real-TMS sandbox integration smoke test.
 * Strictly respects the 30 req/min rate limit (makes only 3-4 requests total).
 *
 * Usage (Windows PowerShell):
 *   $env:TMS_API_KEY="your-sandbox-key"
 *   npm run smoke:sandbox
 */
import { RealTmsClient } from '../src/server/tms/real-client.ts';
import { sha256Hex } from '../src/shared/pii.ts';

const BASE_URL = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';

async function main() {
  let apiKey = process.env.TMS_API_KEY;
  if (!apiKey) {
    console.log('No TMS_API_KEY provided; registering temporary sandbox tenant...');
    const res = await fetch(`${BASE_URL}/v1/sandbox/tenants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dellivery NDR Rescue Smoke Test' }),
    });
    if (!res.ok) {
      throw new Error(`Tenant creation failed: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as { api_key?: string; key?: string; token?: string };
    apiKey = json.api_key || json.key || json.token;
    if (!apiKey) {
      throw new Error('Could not locate API key in tenant response');
    }
    console.log('Registered sandbox tenant (key redacted).');
  }

  const client = new RealTmsClient({
    baseUrl: BASE_URL,
    apiKey,
    keyFingerprint: (await sha256Hex(apiKey)).slice(0, 24),
    tenantId: 'smoke_test',
  });

  const page = await client.listNdrs({ status: 'open', page: 1, perPage: 2 });
  console.log(`Fetched ${page.data.length} open NDR(s); next_page=${page.next_page}`);

  if (page.data[0]) {
    const awb = page.data[0].awb;
    const shipment = await client.getShipment(awb);
    console.log(`Fetched shipment ${awb}: status=${shipment?.status}, brand=${shipment?.brand}`);
  }

  const pin = await client.checkPincode('560038');
  console.log(`Pincode 560038 serviceable=${pin.serviceable}`);

  const badPin = await client.checkPincode('999999');
  console.log(`Pincode 999999 serviceable=${badPin.serviceable}`);
}

void main();
