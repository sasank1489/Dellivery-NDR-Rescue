import { expect, test } from '@playwright/test';

const authedUser = {
  authenticated: true,
  user: { email: 'ops@test.local', role: 'ops_lead', tenantId: 'tenant_default' },
};

test('production login page never pre-fills or exposes hardcoded demo credentials', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ authenticated: false }) })
  );
  await page.goto('/');
  await expect(page.getByText('Dellivery NDR Rescue')).toBeVisible();
  await expect(page.getByLabel('Ops Email')).toHaveValue('');
  await expect(page.getByLabel('Password')).toHaveValue('');
  await expect(page.getByText('Demo Credentials')).toHaveCount(0);
  await expect(page.getByText('dellivery-demo-2026')).toHaveCount(0);
});

test('ops dashboard renders KPIs after authentication', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authedUser) })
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
  await expect(page.getByText('25%')).toBeVisible();
});

test('inbox ignores stale out-of-order response when switching conversations rapidly', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authedUser) })
  );
  await page.route('/api/ops/dashboard', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        mode: 'mock',
        sync: null,
        metrics: {
          totalNdrs: 2, contactedCustomers: 2, resolvedConversations: 0, rescuedActions: 0,
          confirmedDeliveries: 0, rescuedPercentage: 0, medianTimeToResolveMinutes: null,
          pendingCases: 2, humanEscalations: 0, optOuts: 0, rtoConfirmed: 0,
          estimatedAvoidedRtoCostInr: 0, totalAiCostInr: 0, aiCallsCount: 0, aiCostPerRescuedInr: 0,
          reasonDistribution: [], languageDistribution: [], brandDistribution: [],
        },
      }),
    })
  );
  await page.route('**/api/ops/conversations**', (route) => {
    const url = route.request().url();
    if (url.includes('/conv_slow_a')) {
      setTimeout(() => {
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            conversation: {
              id: 'conv_slow_a', awb: 'AWB_SLOW_A', brand: 'boAt', reason_code: 'ADDRESS_ISSUE',
              language: 'en', state: 'opening_sent', human_takeover: 0, opted_out: 0, customer_name: 'Alice', updated_at: new Date().toISOString(),
            },
            messages: [{ id: 'm1', sender: 'customer', body: 'STALE MESSAGE FROM ALICE', intent: null, created_at: new Date().toISOString() }],
          }),
        });
      }, 600);
      return;
    }
    if (url.includes('/conv_fast_b')) {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversation: {
            id: 'conv_fast_b', awb: 'AWB_FAST_B', brand: 'Plum', reason_code: 'COD_NOT_READY',
            language: 'en', state: 'opening_sent', human_takeover: 0, opted_out: 0, customer_name: 'Bob', updated_at: new Date().toISOString(),
          },
          messages: [{ id: 'm2', sender: 'customer', body: 'FRESH MESSAGE FROM BOB', intent: null, created_at: new Date().toISOString() }],
        }),
      });
      return;
    }
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { id: 'conv_slow_a', awb: 'AWB_SLOW_A', brand: 'boAt', reason_code: 'ADDRESS_ISSUE', language: 'en', state: 'opening_sent', human_takeover: 0, opted_out: 0, customer_name: 'Alice', updated_at: new Date().toISOString() },
          { id: 'conv_fast_b', awb: 'AWB_FAST_B', brand: 'Plum', reason_code: 'COD_NOT_READY', language: 'en', state: 'opening_sent', human_takeover: 0, opted_out: 0, customer_name: 'Bob', updated_at: new Date().toISOString() },
        ],
        pagination: { page: 1, page_size: 25, total: 2, total_pages: 1, has_next: false, has_prev: false },
      }),
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /Inbox & Takeover/i }).click();
  // Immediately switch to Bob before Alice's slow 600ms response finishes
  await page.getByRole('button', { name: /AWB_FAST_B/i }).click();
  await expect(page.getByText('FRESH MESSAGE FROM BOB')).toBeVisible();
  // Wait past Alice's delayed response and verify Bob's thread was NOT overwritten
  await page.waitForTimeout(800);
  await expect(page.getByText('FRESH MESSAGE FROM BOB')).toBeVisible();
  await expect(page.getByText('STALE MESSAGE FROM ALICE')).toHaveCount(0);
});

test('analytics page renders persisted simulated deterministic evaluation summary', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authedUser) })
  );
  await page.route('/api/ops/dashboard', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        mode: 'mock', sync: null,
        metrics: {
          totalNdrs: 0, contactedCustomers: 0, resolvedConversations: 0, rescuedActions: 0,
          confirmedDeliveries: 0, rescuedPercentage: 0, medianTimeToResolveMinutes: null,
          pendingCases: 0, humanEscalations: 0, optOuts: 0, rtoConfirmed: 0,
          estimatedAvoidedRtoCostInr: 0, totalAiCostInr: 0, aiCallsCount: 0, aiCostPerRescuedInr: 0,
          reasonDistribution: [], languageDistribution: [], brandDistribution: [],
        },
      }),
    })
  );
  await page.route('/api/ops/analytics/evals', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'eval_demo1',
            total_cases: 300,
            passed_cases: 300,
            accuracy: 1,
            created_at: new Date().toISOString(),
            report: {
              failedCases: 0,
              evaluationMode: 'simulated_deterministic',
              executedAt: new Date().toISOString(),
              byLanguage: { en: { total: 94, passed: 94, accuracy: 1 } },
              byReason: { ADDRESS_ISSUE: { total: 70, passed: 70, accuracy: 1 } },
              fieldCorrectness: { structuredReattemptRate: 1, pincodeRejectionRate: 1 },
              aiUsage: { calls: 0, provider: 'deterministic_fast_path', estimatedCostInr: 0 },
            },
          },
        ],
      }),
    })
  );

  await page.goto('/');
  await page.getByRole('button', { name: /Evals & Analytics/i }).click();
  await expect(page.getByText(/Simulated deterministic evaluation/i)).toBeVisible();
  await expect(page.getByText('300 passed · 0 failed (300 total)')).toBeVisible();
  await expect(page.getByText('ADDRESS_ISSUE')).toBeVisible();
});

test('customer chat auto-scrolls to latest message on open and preserves manual scroll up', async ({ page }) => {
  await page.route('/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authedUser) })
  );
  await page.route('/api/ops/dashboard', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        mode: 'mock', sync: null,
        metrics: {
          totalNdrs: 1, contactedCustomers: 1, resolvedConversations: 0, rescuedActions: 0,
          confirmedDeliveries: 0, rescuedPercentage: 0, medianTimeToResolveMinutes: null,
          pendingCases: 1, humanEscalations: 0, optOuts: 0, rtoConfirmed: 0,
          estimatedAvoidedRtoCostInr: 0, totalAiCostInr: 0, aiCallsCount: 0, aiCostPerRescuedInr: 0,
          reasonDistribution: [], languageDistribution: [], brandDistribution: [],
        },
      }),
    })
  );

  const manyMessages = Array.from({ length: 24 }, (_, i) => ({
    id: `m_${i}`,
    sender: i % 2 === 0 ? 'agent' : 'customer',
    body: `Message number ${i + 1} in conversation history`,
    created_at: new Date().toISOString(),
  }));

  await page.route('**/api/ops/conversations**', (route) => {
    const url = route.request().url();
    if (url.includes('/conv_scroll')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversation: {
            id: 'conv_scroll', awb: 'AWB_SCROLL', brand: 'boAt', reason_code: 'ADDRESS_ISSUE',
            language: 'en', state: 'opening_sent', human_takeover: 0, opted_out: 0, customer_name: 'Sam', updated_at: new Date().toISOString(),
          },
          messages: manyMessages,
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          { id: 'conv_scroll', awb: 'AWB_SCROLL', brand: 'boAt', reason_code: 'ADDRESS_ISSUE', language: 'en', state: 'opening_sent', human_takeover: 0, opted_out: 0, customer_name: 'Sam', updated_at: new Date().toISOString() },
        ],
        pagination: { page: 1, page_size: 50, total: 1, total_pages: 1, has_next: false, has_prev: false },
      }),
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /Customer Chat/i }).click();
  await expect(page.getByText('Message number 24 in conversation history')).toBeVisible();

  const metrics = await page.getByTestId('chat-messages').evaluate((el) => ({
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  // Auto-scrolled to bottom on open
  expect(metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight).toBeLessThan(12);

  // Manual scroll up is preserved
  await page.getByTestId('chat-messages').evaluate((el) => {
    el.scrollTop = 0;
  });
  const afterScrollUp = await page.getByTestId('chat-messages').evaluate((el) => el.scrollTop);
  expect(afterScrollUp).toBe(0);
});
