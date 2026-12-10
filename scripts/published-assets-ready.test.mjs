import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ACTIVE_RUN_STATUSES,
  PreflightUnavailable,
  activePublisherRuns,
  listActivePublisherRuns,
  listWorkflowRuns,
  main,
  scopeFromEvent,
  waitForPublishers,
  workflowRunsUrl,
} from './published-assets-ready.mjs';

const SHA = '758b39e9623daae477478f2ecd6dd479784e3dca';

function run(name, overrides = {}) {
  return {
    id: 1,
    name,
    status: 'completed',
    conclusion: 'success',
    event: 'push',
    head_sha: SHA,
    head_branch: 'main',
    created_at: '2026-12-07T00:00:00Z',
    run_started_at: '2026-12-07T00:00:00Z',
    html_url: `https://example.test/${name.replaceAll(' ', '-')}`,
    ...overrides,
  };
}

function completed() {
  return [run('Windows installer'), run('Android APK'), run('iOS app')];
}

test('every active publisher run is eligible, across branches and attempts', () => {
  const runs = [
    run('Windows installer', {
      id: 1,
      status: 'in_progress',
      head_branch: 'main',
    }),
    run('Windows installer', {
      id: 2,
      status: 'queued',
      head_branch: 'android-shell',
    }),
    run('Android APK', {
      id: 3,
      status: 'waiting',
      head_branch: 'android-shell',
    }),
    run('iOS app', { id: 4, status: 'requested' }),
    run('iOS app', { id: 5, status: 'pending' }),
    run('iOS app', { id: 6, status: 'completed' }),
    run('iOS app', {
      id: 7,
      status: 'in_progress',
      event: 'pull_request',
    }),
    run('CI', { id: 8, status: 'in_progress' }),
  ];
  assert.deepEqual(
    activePublisherRuns(runs).map((entry) => entry.id),
    [1, 2, 3, 4, 5],
  );
});

test('a newer completed attempt does not hide an older active one', () => {
  const runs = [
    run('Windows installer', {
      id: 1,
      status: 'in_progress',
      run_started_at: '2026-12-07T00:00:00Z',
    }),
    run('Windows installer', {
      id: 2,
      status: 'completed',
      run_started_at: '2026-12-07T00:01:00Z',
    }),
  ];
  assert.deepEqual(
    activePublisherRuns(runs).map((entry) => entry.id),
    [1],
  );
});

test('a duplicate run id is only reported once', () => {
  const runs = [
    run('Windows installer', { id: 1, status: 'queued' }),
    run('Windows installer', { id: 1, status: 'in_progress' }),
  ];
  assert.deepEqual(
    activePublisherRuns(runs).map((entry) => entry.id),
    [1],
  );
});

test('the event names the triggering commit, or the default branch', () => {
  assert.equal(
    scopeFromEvent({
      workflow_run: {
        head_sha: SHA,
        head_branch: 'main',
        event: 'push',
      },
    }),
    `commit ${SHA}`,
  );
  assert.equal(
    scopeFromEvent({ repository: { default_branch: 'main' } }, {}),
    'main',
  );
  assert.equal(
    scopeFromEvent(
      { repository: { default_branch: 'main' } },
      { GITHUB_REF_NAME: 'android-shell' },
    ),
    'main',
  );
});

test('the API query pages through active runs', () => {
  assert.equal(
    workflowRunsUrl({ repo: 'o/r', status: 'queued' }),
    'https://api.github.com/repos/o/r/actions/runs?per_page=100&status=queued&page=1',
  );
  assert.equal(
    workflowRunsUrl({ repo: 'o/r', status: 'in_progress', page: 2 }),
    'https://api.github.com/repos/o/r/actions/runs?per_page=100&status=in_progress&page=2',
  );
});

test('a transient API failure defers instead of looking settled', async () => {
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      token: 'test-token',
      status: 'queued',
      fetchImpl: async () => new Response('{}', { status: 502 }),
      sleep: async () => {},
    }),
    (error) =>
      error instanceof PreflightUnavailable && /HTTP 502/.test(error.message),
  );
});

test('a transient API failure is retried before it is surfaced', async () => {
  let calls = 0;
  const sleeps = [];
  const runs = await listWorkflowRuns({
    repo: 'o/r',
    token: 'test-token',
    status: 'queued',
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? new Response('{}', { status: 502 })
        : new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
    },
    sleep: async (ms) => sleeps.push(ms),
  });
  assert.deepEqual(runs, []);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1_000]);
});

test('a client error is still a real failure, not a deferral', async () => {
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      token: 'test-token',
      status: 'queued',
      fetchImpl: async () => new Response('{}', { status: 400 }),
    }),
    (error) =>
      error instanceof Error && !(error instanceof PreflightUnavailable),
  );
});

test('a permission 403 is not hidden as a rate-limit deferral', async () => {
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      token: 'test-token',
      status: 'queued',
      fetchImpl: async () => new Response('{}', { status: 403 }),
    }),
    (error) =>
      error instanceof Error && !(error instanceof PreflightUnavailable),
  );
});

test('a secondary rate-limit 403 defers instead of failing red', async () => {
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      token: 'test-token',
      status: 'queued',
      fetchImpl: async () =>
        new Response('{}', {
          status: 403,
          headers: { 'retry-after': '60' },
        }),
      sleep: async () => {},
    }),
    (error) => error instanceof PreflightUnavailable,
  );
});

test('a 429 defers instead of failing red', async () => {
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      token: 'test-token',
      status: 'queued',
      fetchImpl: async () =>
        new Response('{}', {
          status: 429,
          headers: { 'retry-after': '60' },
        }),
      sleep: async () => {},
    }),
    (error) => error instanceof PreflightUnavailable,
  );
});

test('a network error defers after bounded retries', async () => {
  let calls = 0;
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      token: 'test-token',
      status: 'queued',
      fetchImpl: async () => {
        calls += 1;
        throw new Error('ECONNRESET');
      },
      sleep: async () => {},
    }),
    (error) => error instanceof PreflightUnavailable,
  );
  assert.equal(calls, 3);
});

test('listWorkflowRuns follows pages until the last one', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    const page = new URL(url).searchParams.get('page');
    const workflow_runs =
      page === '1'
        ? Array.from({ length: 100 }, (_, index) =>
            run('CI', { id: index + 1, status: 'queued' }),
          )
        : [run('CI', { id: 101, status: 'queued' })];
    return new Response(JSON.stringify({ workflow_runs }), { status: 200 });
  };
  const runs = await listWorkflowRuns({
    repo: 'o/r',
    token: 'test-token',
    status: 'queued',
    fetchImpl,
  });
  assert.equal(runs.length, 101);
  assert.deepEqual(
    urls.map((url) => new URL(url).searchParams.get('page')),
    ['1', '2'],
  );
});

test('listActivePublisherRuns asks for every non-completed status', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    const status = new URL(url).searchParams.get('status');
    return new Response(
      JSON.stringify({
        workflow_runs: [
          run('Android APK', { id: status, status, head_branch: 'main' }),
        ],
      }),
      { status: 200 },
    );
  };
  const runs = await listActivePublisherRuns({
    repo: 'o/r',
    token: 'test-token',
    fetchImpl,
  });
  assert.equal(runs.length, ACTIVE_RUN_STATUSES.length);
  assert.deepEqual(
    urls.map((url) => new URL(url).searchParams.get('status')),
    ACTIVE_RUN_STATUSES,
  );
});

test('the gate waits for the active publisher and then verifies', async () => {
  let now = 0;
  const sleeps = [];
  const pages = [
    [
      run('Windows installer', { status: 'in_progress' }),
      run('Android APK', { status: 'queued' }),
      run('iOS app'),
    ],
    [
      run('Windows installer', { status: 'completed' }),
      run('Android APK', { status: 'completed' }),
      run('iOS app', { status: 'completed' }),
    ],
  ];
  const result = await waitForPublishers({
    fetchRuns: async () => pages.shift(),
    waitMs: 1_000,
    pollMs: 100,
    settleMs: 0,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });
  assert.equal(result.ready, true);
  assert.deepEqual(result.active, []);
  assert.deepEqual(sleeps, [100]);
});

test('a still-active publisher defers instead of producing a red gate', async () => {
  let now = 0;
  const sleeps = [];
  const result = await waitForPublishers({
    fetchRuns: async () => [
      run('Windows installer', { status: 'in_progress' }),
      run('Android APK', { status: 'completed' }),
      run('iOS app', { status: 'completed' }),
    ],
    waitMs: 250,
    pollMs: 100,
    settleMs: 0,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });
  assert.equal(result.ready, false);
  assert.deepEqual(
    result.active.map((entry) => entry.name),
    ['Windows installer'],
  );
  assert.deepEqual(sleeps, [100, 100, 50]);
});

test('a clean read is rechecked after a short settle before verifying', async () => {
  let now = 0;
  const sleeps = [];
  const pages = [
    completed(),
    [run('Windows installer', { status: 'queued' })],
    completed(),
    completed(),
  ];
  const result = await waitForPublishers({
    fetchRuns: async () => pages.shift(),
    waitMs: 1_000,
    pollMs: 100,
    settleMs: 50,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });
  assert.equal(result.ready, true);
  assert.deepEqual(sleeps, [50, 100, 50]);
});

function gateEnvironment(directory) {
  const eventPath = path.join(directory, 'event.json');
  writeFileSync(
    eventPath,
    JSON.stringify({
      repository: { default_branch: 'main' },
      workflow_run: { head_sha: SHA, head_branch: 'main', event: 'push' },
    }),
  );
  return {
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_REPOSITORY: 'o/r',
    GH_TOKEN: 'test-token',
    GITHUB_OUTPUT: path.join(directory, 'output.txt'),
    GITHUB_STEP_SUMMARY: path.join(directory, 'summary.md'),
  };
}

test('main defers while a publisher is active', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'gate-main-active-'));
  try {
    const env = gateEnvironment(directory);
    const code = await main(env, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            workflow_runs: [
              run('Windows installer', { id: 1, status: 'in_progress' }),
            ],
          }),
          { status: 200 },
        ),
      waitMs: 0,
      pollMs: 0,
      settleMs: 0,
      sleep: async () => {},
    });
    assert.equal(code, 0);
    assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /ready=false/);
    assert.match(
      readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'),
      /did not verify a half-published release/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('main defers when the Actions API is unavailable', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'gate-main-api-'));
  try {
    const env = gateEnvironment(directory);
    const code = await main(env, {
      fetchImpl: async () =>
        new Response('{}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0' },
        }),
      waitMs: 0,
      pollMs: 0,
      settleMs: 0,
      sleep: async () => {},
    });
    assert.equal(code, 0);
    assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /ready=false/);
    assert.match(
      readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'),
      /GitHub Actions API is unavailable/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
