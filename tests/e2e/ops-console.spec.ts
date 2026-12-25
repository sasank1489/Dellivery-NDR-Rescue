import { expect, test } from '@playwright/test';

test('login page renders cleanly for ops console', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ authenticated: false }) })
  );
  await page.goto('/');
  await expect(page.getByText('Dellivery NDR Rescue')).toBeVisible();
  await expect(page.getByRole('button', { name: /Sign in to Ops Console/i })).toBeVisible();
});

test('ops dashboard renders KPIs after demo login', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authenticated: true, user: { email: 'ops@dellivery.local', role: 'ops_lead', tenantId: 'tenant_default' } }),
    })
  );
  await page.route('/api/ops/dashboard', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        mode: 'mock',
        sync: { next_page: 1, last_polled_at: new Date().toISOString(), last_ndr_count: 8, last_error: null },
        metrics: {
          totalNdrs: 8,
          contactedCustomers: 8,
          resolvedConversations: 3,
          rescuedActions: 2,
          confirmedDeliveries: 0,
          rescuedPercentage: 25,
          medianTimeToResolveMinutes: 4.5,
          pendingCases: 5,
          humanEscalations: 0,
          optOuts: 1,
          rtoConfirmed: 0,
          estimatedAvoidedRtoCostInr: 350,
          totalAiCostInr: 0,
          aiCallsCount: 0,
          aiCostPerRescuedInr: 0,
          reasonDistribution: [{ reason_code: 'CUSTOMER_NOT_REACHABLE', count: 3 }],
          languageDistribution: [{ language: 'en', count: 4 }],
          brandDistribution: [],
        },
      }),
    })
  );

  await page.goto('/');
  await expect(page.getByText('Operations Dashboard')).toBeVisible();
  await expect(page.getByText('Total NDRs')).toBeVisible();
  await expect(page.getByText('25%')).toBeVisible();
});
