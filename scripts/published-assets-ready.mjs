#!/usr/bin/env node
/**
 * Readiness preflight for the published-assets gate.
 *
 * `published-assets.yml` runs when any of the three publishers completes. That
 * event says nothing about the other two: a fast Windows build can finish while
 * the APK or IPA is still uploading, and verifying the rolling releases at that
 * moment reports a half-written release as a failure.
 *
 * This script asks the Actions API for the publisher runs belonging to the same
 * commit. It waits while one is still queued or in progress. If they outlast
 * the bounded wait, it sets `ready=false` instead of failing; the completion of
 * the last publisher runs the gate again and performs the real verification.
 *
 * A scheduled or manually dispatched gate has no head SHA, so it looks for
 * active publisher runs on the default branch and defers the same way.
 *
 * Usage (the workflow supplies the environment):
 *   GH_TOKEN=... GITHUB_REPOSITORY=owner/name GITHUB_EVENT_PATH=... \
 *     node scripts/published-assets-ready.mjs
 */
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The workflows that write the three rolling releases. */
export const PUBLISHER_WORKFLOWS = Object.freeze([
  'Windows installer',
  'Android APK',
  'iOS app',
]);

/** Bounded wait; a later publisher completion starts a fresh gate after this. */
export const DEFAULT_WAIT_MS = 15 * 60_000;
export const DEFAULT_POLL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 20_000;
const API_VERSION = '2022-11-28';

function runTimestamp(run) {
  const value = Date.parse(run?.run_started_at || run?.created_at || '');
  return Number.isFinite(value) ? value : 0;
}

function newerRun(a, b) {
  const at = runTimestamp(a);
  const bt = runTimestamp(b);
  if (at !== bt) return at > bt;
  return Number(a?.id ?? 0) > Number(b?.id ?? 0);
}

/**
 * The commit or branch whose publisher runs this gate has to watch.
 *
 * A `workflow_run` event carries the publishing commit. A schedule or manual
 * gate has no parent run, so it watches the default branch for active
 * publishers.
 */
export function targetFromEvent(event = {}, env = {}) {
  const run = event?.workflow_run;
  if (run?.head_sha) {
    return {
      mode: 'sha',
      headSha: String(run.head_sha),
      headBranch: String(run.head_branch || ''),
      event: String(run.event || ''),
    };
  }
  return {
    mode: 'branch',
    headBranch:
      event?.repository?.default_branch || env.GITHUB_REF_NAME || 'main',
  };
}

/**
 * The latest run of each publisher for the target commit or branch.
 *
 * Old runs and pull-request runs are ignored: a push can leave several runs for
 * one SHA (reruns, an earlier failed attempt), and only the newest one can
 * still be publishing. A publisher that was filtered out by its path rules has
 * no run at all and is simply absent.
 */
export function selectPublisherRuns(runs = [], target = {}) {
  const names = new Set(PUBLISHER_WORKFLOWS);
  const byName = new Map();
  const sha = target.mode === 'sha' ? target.headSha : '';
  const branch = target.headBranch || '';
  const event = target.mode === 'sha' ? target.event : '';

  for (const run of Array.isArray(runs) ? runs : []) {
    if (!run || !names.has(run.name) || run.event === 'pull_request') continue;
    if (sha) {
      if (run.head_sha !== sha) continue;
      if (branch && run.head_branch !== branch) continue;
      if (event && run.event !== event) continue;
    } else if (run.head_branch !== branch) {
      continue;
    }
    const current = byName.get(run.name);
    if (!current || newerRun(run, current)) byName.set(run.name, run);
  }

  return PUBLISHER_WORKFLOWS.map((name) => byName.get(name)).filter(Boolean);
}

/** Publisher runs that have not reached `completed` yet. */
export function activePublisherRuns(runs = [], target = {}) {
  return selectPublisherRuns(runs, target).filter(
    (run) => run.status !== 'completed',
  );
}

/** Human-readable detail for the step summary and the notice. */
export function describeRun(run) {
  const status = run.status || 'unknown';
  const url = run.html_url ? ` (${run.html_url})` : '';
  return `${run.name}: ${status}${url}`;
}

/** The Actions API URL for the target's publisher runs. */
export function workflowRunsUrl({
  repo,
  target,
  perPage = 100,
  status = '',
} = {}) {
  const query = new URLSearchParams({ per_page: String(perPage) });
  if (target?.mode === 'sha') query.set('head_sha', target.headSha);
  else query.set('branch', target?.headBranch || 'main');
  if (status) query.set('status', status);
  return `https://api.github.com/repos/${repo}/actions/runs?${query}`;
}

/** Read the publisher runs for the target, without following pagination. */
export async function listWorkflowRuns({
  repo,
  target,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const readPage = async (status = '') => {
    const response = await fetchImpl(
      workflowRunsUrl({ repo, target, status }),
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': API_VERSION,
        },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!response.ok) {
      const subject =
        target?.mode === 'sha'
          ? `commit ${target.headSha}`
          : `branch ${target?.headBranch}`;
      throw new Error(
        `GitHub Actions API answered HTTP ${response.status} while reading ${subject}`,
      );
    }
    const payload = await response.json();
    return Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [];
  };

  // A branch can have hundreds of runs. Asking for all of them and filtering
  // client-side would miss a publisher pushed out of the first page, so ask the
  // API for only the two active statuses. A commit has at most a handful of
  // runs, so its exact-SHA page is bounded already.
  if (target?.mode === 'branch') {
    const pages = await Promise.all(
      ['queued', 'in_progress'].map((status) => readPage(status)),
    );
    return pages.flat();
  }
  return readPage();
}

/**
 * Poll until no publisher for the target is still active.
 *
 * `fetchRuns`, `now` and `sleep` are injectable so the race is covered without
 * a network or real timers. A timeout is a successful deferral, not a failure:
 * the next publisher completion will run the gate again.
 */
export async function waitForPublishers({
  fetchRuns,
  target,
  waitMs = DEFAULT_WAIT_MS,
  pollMs = DEFAULT_POLL_MS,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (typeof fetchRuns !== 'function') {
    throw new TypeError('waitForPublishers needs a fetchRuns function');
  }
  const deadline = now() + Math.max(0, Number(waitMs) || 0);
  for (;;) {
    const runs = await fetchRuns();
    const active = activePublisherRuns(runs, target);
    if (!active.length) return { ready: true, active: [], runs };
    if (now() >= deadline) return { ready: false, active, runs };
    await sleep(Math.max(0, Math.min(pollMs, deadline - now())));
  }
}

function writeOutput(name, value, env = process.env) {
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
  } else {
    console.log(`${name}=${value}`);
  }
}

function writeSummary(lines, env = process.env) {
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  }
}

async function main(env = process.env) {
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('GITHUB_EVENT_PATH is not set');
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!repo) throw new Error('GITHUB_REPOSITORY is not set');
  if (!token) throw new Error('GH_TOKEN or GITHUB_TOKEN is required');

  const event = JSON.parse(readFileSync(eventPath, 'utf8'));
  const target = targetFromEvent(event, env);
  const result = await waitForPublishers({
    target,
    fetchRuns: () => listWorkflowRuns({ repo, target, token }),
  });

  if (result.ready) {
    const scope =
      target.mode === 'sha' ? `commit ${target.headSha}` : target.headBranch;
    console.log(
      `Published assets gate: publisher workflows settled for ${scope}`,
    );
    writeSummary(
      [
        `### Published assets gate`,
        '',
        `All publisher workflows for ${scope} have finished; verifying the releases.`,
      ],
      env,
    );
    writeOutput('ready', 'true', env);
    return 0;
  }

  const active = result.active.map(describeRun);
  console.log(
    `::notice::Published assets gate deferred: ${active.join(', ')} still publishing. The last publisher completion will verify the releases.`,
  );
  writeSummary(
    [
      `### Published assets gate deferred`,
      '',
      'The gate did not verify a half-published release.',
      '',
      ...active.map((line) => `- ${line}`),
      '',
      'The completion of the last publisher will run the gate again.',
    ],
    env,
  );
  writeOutput('ready', 'false', env);
  return 0;
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : '';
if (import.meta.url === invokedPath) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`::error::${error.message}`);
      process.exitCode = 1;
    },
  );
}
