// Datos falsos para ver todos los estados y detalles sin tener sesiones reales abiertas.
const STEP_MS = 5000;

function demoSessions(now) {
  const step = Math.floor(now / STEP_MS);
  const ago = (s) => now - s * 1000;
  const pick = (list, offset = 0) => list[(step + offset) % list.length];

  const helpers = [
    { id: 'd1a', description: 'Explore payment flow', agentType: 'Explore', model: 'sonnet' },
    { id: 'd1b', description: 'Review checkout diff', agentType: 'review-risk', model: 'opus' },
    { id: 'd1c', description: 'Write e2e tests', agentType: 'general-purpose', model: 'sonnet' },
    { id: 'd1d', description: 'Plan the migration', agentType: 'Plan', model: 'opus' },
    { id: 'd1e', description: 'Fetch Stripe docs', agentType: 'web-fetch', model: 'haiku' },
  ];
  const jobs = [
    ['Grep', 'Grep: stripe.charges'],
    ['Read', 'Read: CheckoutForm.tsx'],
    ['Bash', 'Bash: Run unit tests'],
    ['Edit', 'Edit: cart.ts'],
    ['WebFetch', 'WebFetch: stripe.com/docs/api'],
  ];
  const visibleHelpers = helpers.slice(0, 2 + (step % 4)).map((h, i) => {
    const state = pick(['working', 'working', 'done', 'working', 'attention'], i * 2);
    const [tool, activity] = pick(jobs, i);
    return {
      ...h,
      state,
      tool: state === 'done' ? null : state === 'attention' ? 'Bash' : tool,
      activity: {
        working: activity,
        done: 'Finished its task',
        attention: 'Bash: npm run e2e — running 41s (may be waiting for your approval)',
      }[state],
      lastText: 'The payment flow goes through CheckoutService → StripeGateway → webhook handler.',
      lastPrompt: '',
      recent: ['Glob: src/**/*.ts', 'Read: CheckoutService.ts', 'Grep: stripe.charges'],
      cwd: '/Users/demo/code/shop-frontend',
      branch: 'feat/checkout',
      lastActivityAt: ago(3 + i * 7),
      startedAt: ago(600 - i * 30),
    };
  });

  const leadWorking = step % 3 === 2;
  const flakyWorking = step % 3 === 1;

  return [
    {
      id: 'demo-1',
      title: 'Checkout redesign',
      project: 'shop-frontend',
      state: leadWorking ? 'working' : 'delegating',
      tool: leadWorking ? 'Edit' : null,
      activity: leadWorking ? 'Edit: CheckoutPage.tsx' : 'Waiting for 3 subagents: Explore payment flow, Review checkout diff, Write e2e tests',
      lastText: 'I will split the work: one agent maps payments, another reviews the diff.',
      lastPrompt: 'Redesign the checkout page and keep the payment flow intact',
      recent: ['Read: CheckoutPage.tsx', 'Agent: Explore payment flow', 'Agent: Review checkout diff'],
      cwd: '/Users/demo/code/shop-frontend',
      branch: 'feat/checkout',
      model: 'claude-opus-5-5',
      toolCount: 320,
      lastActivityAt: ago(2),
      startedAt: ago(95 * 60),
      subagents: visibleHelpers,
    },
    {
      id: 'demo-3',
      title: 'Update checkout docs',
      project: 'shop-frontend',
      state: 'waiting',
      tool: null,
      activity: 'Finished — waiting for your reply',
      lastText: 'Docs updated. Do you want me to open a PR?',
      lastPrompt: 'Document the new checkout steps',
      recent: ['Read: CHECKOUT.md', 'Write: checkout-v2.md'],
      cwd: '/Users/demo/code/shop-frontend',
      branch: 'docs/checkout',
      model: 'claude-opus-5-5',
      toolCount: 45,
      lastActivityAt: ago(95),
      startedAt: ago(40 * 60),
      subagents: [],
    },
    {
      id: 'demo-2',
      title: 'Fix flaky payment tests',
      project: 'payments-api',
      state: flakyWorking ? 'working' : 'attention',
      tool: flakyWorking ? 'Read' : 'Bash',
      activity: flakyWorking ? 'Read: retry.go' : 'Bash: npm run migrate — running 42s (may be waiting for your approval)',
      lastText: 'The flakiness comes from a shared Redis key between tests.',
      lastPrompt: 'Why do the payment tests fail randomly?',
      recent: ['Read: retry.go', 'Bash: go test ./...', 'Bash: npm run migrate'],
      cwd: '/Users/demo/code/payments-api',
      branch: 'fix/flaky-tests',
      model: 'claude-sonnet-5-5',
      toolCount: 120,
      lastActivityAt: ago(42),
      startedAt: ago(70 * 60),
      subagents: [
        {
          id: 'd2a',
          description: 'Reproduce the race',
          agentType: 'general-purpose',
          state: 'done',
          tool: null,
          activity: 'Finished its task',
          lastText: 'Reproduced with -count=50: 3 failures, all on the shared key.',
          lastPrompt: '',
          recent: ['Bash: go test -count=50'],
          model: 'sonnet',
          lastActivityAt: ago(120),
          startedAt: ago(30 * 60),
        },
      ],
    },
    {
      id: 'demo-4',
      title: 'Refactor auth module',
      project: 'auth-service',
      state: step % 3 === 2 ? 'error' : 'sleeping',
      tool: null,
      activity: step % 3 === 2 ? 'API Error: 529 overloaded' : 'Idle for 24m · Finished — waiting for your reply',
      lastText: 'Refactor done; 3 tests still need updating.',
      lastPrompt: 'Refactor the auth module into smaller services',
      recent: ['Edit: session.ts', 'Bash: npm test'],
      cwd: '/Users/demo/code/auth-service',
      branch: 'refactor/auth',
      model: 'claude-sonnet-5-5',
      toolCount: 210,
      lastActivityAt: ago(24 * 60),
      startedAt: ago(50 * 60),
      subagents: [],
    },
  ];
}

module.exports = { demoSessions };
