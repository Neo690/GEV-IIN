#!/usr/bin/env node
/**
 * Readiness preflight for the published-assets gate.
 *
 * `published-assets.yml` runs when any publisher completes. That event says
 * nothing about the other two: a fast Windows build can finish while the APK or
 * IPA is still uploading, and verifying the rolling releases at that moment
 * reports a half-written release as a failure.
 *
 * The three publishers write the same rolling tags from more than one branch.
 * The release is therefore global: a gate on one branch must not verify while
 * a publisher on another branch is still uploading. This script asks the
 * Actions API for every active run of the three publisher workflows, regardless
 * of branch, commit or trigger, and waits while any of them is still active.
 *
 * If they outlast the bounded wait, it sets `ready=false` instead of failing;
 * the completion of the last publisher runs the gate again and performs the
 * real verification. Once no active run is visible, it rechecks after a short
 * settle interval so a run that is being created cannot slip through.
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
// Five status queries per poll; a longer interval keeps the token well inside
// the repository's 1,000-request hourly budget even with retries.
export const DEFAULT_POLL_MS = 30_000;
/** A second clean read catches a run created just after the first one. */
export const DEFAULT_SETTLE_MS = 5_000;
const REQUEST_TIMEOUT_MS = 20_000;
const API_VERSION = '2022-11-28';
const PER_PAGE = 100;
const MAX_PAGES = 10;
const MAX_RETRIES = 2;
const RETRY_BASE_MS = 1_000;

/** A transient GitHub failure: defer instead of turning the gate red. */
export class PreflightUnavailable extends Error {
  constructor(message) {
    super(message);
    this.name = 'PreflightUnavailable';
  }
}

function isRateLimitResponse(response) {
  return (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers?.get?.('x-ratelimit-remaining') === '0' ||
        response.headers?.has?.('retry-after')))
  );
}

function isRetryableResponse(response) {
  return response.status >= 500 || isRateLimitResponse(response);
}

/** Every state the Actions API can use for a run that has not completed. */
export const ACTIVE_RUN_STATUSES = Object.freeze([
  'queued',
  'in_progress',
  'waiting',
  'requested',
  'pending',
]);

/**
 * The scope named in the notice and summary. The readiness decision is global;
 * this only tells a reader which commit or branch triggered this gate.
 */
export function scopeFromEvent(event = {}, env = {}) {
  const run = event?.workflow_run;
  if (run?.head_sha) return `commit ${String(run.head_sha)}`;
  return String(
    event?.repository?.default_branch || env.GITHUB_REF_NAME || 'main',
  );
}

/**
 * Every non-completed run of a publisher workflow.
 *
 * A publisher run is release-capable even when a newer run of the same
 * workflow exists, so the set must not be collapsed to the latest run per
 * workflow. Pull-request builds write no release and are ignored.
 */
export function activePublisherRuns(runs = []) {
  const names = new Set(PUBLISHER_WORKFLOWS);
  const seen = new Set();
  return (Array.isArray(runs) ? runs : []).filter((run) => {
    if (!run || !names.has(run.name)) return false;
    if (String(run.event || '').startsWith('pull_request')) return false;
    if (run.status === 'completed') return false;
    if (run.id !== undefined && run.id !== null) {
      if (seen.has(run.id)) return false;
      seen.add(run.id);
    }
    return true;
  });
}

/** Human-readable detail for the step summary and the notice. */
export function describeRun(run) {
  const status = run.status || 'unknown';
  const url = run.html_url ? ` (${run.html_url})` : '';
  return `${run.name}: ${status}${url}`;
}

/** The Actions API URL for one page of active runs. */
export function workflowRunsUrl({
  repo,
  status = '',
  page = 1,
  perPage = PER_PAGE,
} = {}) {
  const query = new URLSearchParams({ per_page: String(perPage) });
  if (status) query.set('status', status);
  query.set('page', String(page));
  return `https://api.github.com/repos/${repo}/actions/runs?${query}`;
}

/**
 * Read every page of active runs for one status. A publisher can be pushed off
 * the first page by unrelated workflows, so a single page is not enough.
 */
export async function listWorkflowRuns({
  repo,
  token,
  status,
  perPage = PER_PAGE,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const runs = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    let response;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        response = await fetchImpl(
          workflowRunsUrl({ repo, status, page, perPage }),
          {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': API_VERSION,
            },
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
      } catch (error) {
        if (attempt < MAX_RETRIES) {
          await sleep(RETRY_BASE_MS * 2 ** attempt);
          continue;
        }
        throw new PreflightUnavailable(
          `GitHub Actions API request failed while reading ${status || 'active'} runs: ${error.message}`,
        );
      }
      if (response.ok) break;
      const detail = `GitHub Actions API answered HTTP ${response.status} while reading ${status || 'active'} runs`;
      if (isRetryableResponse(response)) {
        if (attempt < MAX_RETRIES) {
          await sleep(RETRY_BASE_MS * 2 ** attempt);
          continue;
        }
        throw new PreflightUnavailable(detail);
      }
      throw new Error(detail);
    }
    if (!response?.ok) {
      throw new PreflightUnavailable(
        `GitHub Actions API did not answer while reading ${status || 'active'} runs`,
      );
    }
    const payload = await response.json();
    const pageRuns = Array.isArray(payload?.workflow_runs)
      ? payload.workflow_runs
      : [];
    runs.push(...pageRuns);
    if (pageRuns.length < perPage) return runs;
  }
  throw new Error(
    `GitHub Actions API returned more than ${MAX_PAGES} pages of ${status || 'active'} runs`,
  );
}

/**
 * Every active publisher run in the repository, across all branches and
 * commits. All of them can write the shared rolling tags.
 */
export async function listActivePublisherRuns({
  repo,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
  sleep,
} = {}) {
  const pages = await Promise.all(
    ACTIVE_RUN_STATUSES.map((status) =>
      listWorkflowRuns({
        repo,
        token,
        status,
        fetchImpl,
        timeoutMs,
        sleep,
      }),
    ),
  );
  return activePublisherRuns(pages.flat());
}

/**
 * Poll until no publisher is active anywhere in the repository.
 *
 * `fetchRuns`, `now` and `sleep` are injectable so the race is covered without
 * a network or real timers. A timeout is a successful deferral, not a failure:
 * the next publisher completion will run the gate again. Two consecutive clean
 * reads are required so a run created between polls is not missed.
 */
export async function waitForPublishers({
  fetchRuns,
  waitMs = DEFAULT_WAIT_MS,
  pollMs = DEFAULT_POLL_MS,
  settleMs = DEFAULT_SETTLE_MS,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (typeof fetchRuns !== 'function') {
    throw new TypeError('waitForPublishers needs a fetchRuns function');
  }
  const deadline = now() + Math.max(0, Number(waitMs) || 0);
  let sawCleanRead = false;

  for (;;) {
    const runs = await fetchRuns();
    const active = activePublisherRuns(runs);
    if (!active.length) {
      if (!settleMs || sawCleanRead) return { ready: true, active: [], runs };
      sawCleanRead = true;
      await sleep(Math.max(0, settleMs));
      continue;
    }
    sawCleanRead = false;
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

export async function main(
  env = process.env,
  { fetchImpl = globalThis.fetch, waitMs, pollMs, settleMs, now, sleep } = {},
) {
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('GITHUB_EVENT_PATH is not set');
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!repo) throw new Error('GITHUB_REPOSITORY is not set');
  if (!token) throw new Error('GH_TOKEN or GITHUB_TOKEN is required');

  const event = JSON.parse(readFileSync(eventPath, 'utf8'));
  const scope = scopeFromEvent(event, env);
  let result;
  try {
    result = await waitForPublishers({
      fetchRuns: () =>
        listActivePublisherRuns({
          repo,
          token,
          fetchImpl,
          sleep,
        }),
      waitMs,
      pollMs,
      settleMs,
      now,
      sleep,
    });
  } catch (error) {
    if (!(error instanceof PreflightUnavailable)) throw error;
    console.log(
      `::notice::Published assets gate deferred: GitHub Actions API unavailable (${error.message}). The next publisher completion or scheduled run will verify the releases.`,
    );
    writeSummary(
      [
        `### Published assets gate deferred`,
        '',
        'The GitHub Actions API is unavailable, so the gate did not verify a half-published release.',
        '',
        `- ${error.message}`,
        '',
        'The next publisher completion or scheduled run will run the gate again.',
      ],
      env,
    );
    writeOutput('ready', 'false', env);
    return 0;
  }

  if (result.ready) {
    console.log(
      `Published assets gate: publisher workflows settled release-wide (triggered by ${scope})`,
    );
    writeSummary(
      [
        `### Published assets gate`,
        '',
        `All publisher workflows across the repository are settled (triggered by ${scope}); verifying the releases.`,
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
