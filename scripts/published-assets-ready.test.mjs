import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PUBLISHER_WORKFLOWS,
  activePublisherRuns,
  listWorkflowRuns,
  selectPublisherRuns,
  targetFromEvent,
  waitForPublishers,
  workflowRunsUrl,
} from './published-assets-ready.mjs';

const SHA = '758b39e9623daae477478f2ecd6dd479784e3dca';
const OTHER_SHA = '2df34efe998be34526add625d703dce12cbdb649';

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

test('the latest run of each publisher is the one that can still be publishing', () => {
  const runs = [
    run('Windows installer', {
      id: 1,
      status: 'in_progress',
      created_at: '2026-12-07T00:00:00Z',
      run_started_at: '2026-12-07T00:00:00Z',
    }),
    run('Windows installer', {
      id: 2,
      status: 'completed',
      created_at: '2026-12-07T00:01:00Z',
      run_started_at: '2026-12-07T00:01:00Z',
    }),
    run('Android APK', { id: 3, status: 'in_progress' }),
    run('iOS app', { id: 4, status: 'completed' }),
  ];
  const selected = selectPublisherRuns(runs, {
    mode: 'sha',
    headSha: SHA,
    headBranch: 'main',
    event: 'push',
  });
  assert.deepEqual(
    selected.map((entry) => entry.id),
    [2, 3, 4],
  );
  assert.deepEqual(
    activePublisherRuns(runs, {
      mode: 'sha',
      headSha: SHA,
      headBranch: 'main',
      event: 'push',
    }).map((entry) => entry.name),
    ['Android APK'],
  );
});

test('only the target commit and event are considered', () => {
  const runs = [
    ...completed(),
    run('Windows installer', {
      id: 7,
      status: 'in_progress',
      head_sha: OTHER_SHA,
    }),
    run('Android APK', {
      id: 8,
      status: 'in_progress',
      event: 'pull_request',
    }),
  ];
  const target = {
    mode: 'sha',
    headSha: SHA,
    headBranch: 'main',
    event: 'push',
  };
  assert.deepEqual(
    selectPublisherRuns(runs, target).map((entry) => entry.id),
    [1, 1, 1],
  );
  assert.deepEqual(activePublisherRuns(runs, target), []);
});

test('a scheduled gate watches active publishers on the default branch', () => {
  const runs = [
    run('Windows installer', { id: 1, status: 'completed' }),
    run('Android APK', { id: 2, status: 'queued', head_branch: 'main' }),
    run('iOS app', {
      id: 3,
      status: 'in_progress',
      head_branch: 'android-shell',
    }),
    run('iOS app', { id: 4, status: 'in_progress', event: 'pull_request' }),
  ];
  const target = { mode: 'branch', headBranch: 'main' };
  assert.deepEqual(
    activePublisherRuns(runs, target).map((entry) => entry.name),
    ['Android APK'],
  );
});

test('the event names the publishing commit, or the default branch', () => {
  assert.deepEqual(
    targetFromEvent({
      workflow_run: {
        head_sha: SHA,
        head_branch: 'main',
        event: 'push',
      },
    }),
    { mode: 'sha', headSha: SHA, headBranch: 'main', event: 'push' },
  );
  assert.deepEqual(
    targetFromEvent({ repository: { default_branch: 'main' } }, {}),
    { mode: 'branch', headBranch: 'main' },
  );
  assert.deepEqual(
    targetFromEvent(
      { repository: { default_branch: 'main' } },
      { GITHUB_REF_NAME: 'android-shell' },
    ),
    { mode: 'branch', headBranch: 'main' },
  );
});

test('the API query asks for the commit or the branch', () => {
  assert.equal(
    workflowRunsUrl({
      repo: 'o/r',
      target: { mode: 'sha', headSha: SHA },
    }),
    `https://api.github.com/repos/o/r/actions/runs?per_page=100&head_sha=${SHA}`,
  );
  assert.equal(
    workflowRunsUrl({
      repo: 'o/r',
      target: { mode: 'branch', headBranch: 'main' },
    }),
    'https://api.github.com/repos/o/r/actions/runs?per_page=100&branch=main',
  );
  assert.equal(
    workflowRunsUrl({
      repo: 'o/r',
      target: { mode: 'branch', headBranch: 'main' },
      status: 'queued',
    }),
    'https://api.github.com/repos/o/r/actions/runs?per_page=100&branch=main&status=queued',
  );
});

test('an API failure is surfaced instead of looking settled', async () => {
  await assert.rejects(
    listWorkflowRuns({
      repo: 'o/r',
      target: { mode: 'sha', headSha: SHA, event: 'push' },
      token: 'test-token',
      fetchImpl: async () => new Response('{}', { status: 502 }),
    }),
    /HTTP 502/,
  );
});

test('a scheduled gate asks only for the active publisher statuses', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    const status = new URL(url).searchParams.get('status');
    return new Response(
      JSON.stringify({
        workflow_runs: [
          run('Android APK', {
            id: status === 'queued' ? 1 : 2,
            status,
          }),
        ],
      }),
      { status: 200 },
    );
  };
  const runs = await listWorkflowRuns({
    repo: 'o/r',
    target: { mode: 'branch', headBranch: 'main' },
    token: 'test-token',
    fetchImpl,
  });
  assert.equal(runs.length, 2);
  assert.deepEqual(
    runs.map((entry) => entry.status),
    ['queued', 'in_progress'],
  );
  assert.ok(urls.every((url) => url.includes('branch=main')));
  assert.ok(urls.some((url) => url.includes('status=queued')));
  assert.ok(urls.some((url) => url.includes('status=in_progress')));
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
    target: { mode: 'sha', headSha: SHA, headBranch: 'main', event: 'push' },
    fetchRuns: async () => pages.shift(),
    waitMs: 1_000,
    pollMs: 100,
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
    target: { mode: 'sha', headSha: SHA, headBranch: 'main', event: 'push' },
    fetchRuns: async () => [
      run('Windows installer', { status: 'in_progress' }),
      run('Android APK', { status: 'completed' }),
      run('iOS app', { status: 'completed' }),
    ],
    waitMs: 250,
    pollMs: 100,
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

test('the three publisher names are the three workflows that write releases', () => {
  assert.deepEqual(PUBLISHER_WORKFLOWS, [
    'Windows installer',
    'Android APK',
    'iOS app',
  ]);
});
