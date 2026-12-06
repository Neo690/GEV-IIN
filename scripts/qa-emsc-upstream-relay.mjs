#!/usr/bin/env node
/**
 * qa-emsc-upstream-relay.mjs — integration test for the real EMSC fallback.
 *
 * Unit tests mock both branches of `readEmscResponse`. This gate builds a
 * minimal Vite preview page that imports the shipping EMSC source, then drives
 * it in Chromium:
 *
 *   CORS: the browser refuses the direct FDSN response because it has no
 *         Access-Control-Allow-Origin, exactly as SeismicPortal intermittently
 *         does.
 *   429:  the direct FDSN request answers 429, one of the transient statuses
 *         the source retries through the app.
 *
 * In both cases the source must retry `/api/upstream`, and that route must
 * reach the real SeismicPortal and return a valid snapshot. The relay is the
 * actual `upstreamRelayProxy` mounted by Vite's preview server, not a mock.
 *
 * This is a live-network gate, so it is not part of `npm test`; run it against
 * a preview-capable checkout with a browser installed:
 *
 *   node scripts/qa-emsc-upstream-relay.mjs
 *
 * Exit codes: 0 both paths pass · 1 a startup, source or relay failure.
 */
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import puppeteer from 'puppeteer';
import { upstreamRelayProxy } from '../server/providers/upstream.js';
import { makeFixtureRoot } from '../src/tooling/fixtureRoot.mjs';
import { chromeExecutablePath } from './qa-chrome.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const FDSN_ORIGIN = 'https://www.seismicportal.eu';
const FDSN_PATH = '/fdsnws/event/1/query';
const RELAY_PATH = '/api/upstream';
const TIMEOUT_MS = 30_000;

const C = {
  green: (text) => `\x1b[32m${text}\x1b[0m`,
  red: (text) => `\x1b[31m${text}\x1b[0m`,
  dim: (text) => `\x1b[2m${text}\x1b[0m`,
};

/** The fixture imports the real source module through this alias. */
const SOURCE_ALIAS = 'gev-emsc-source';

const FIXTURE_MAIN = `
import { createEmscEarthquakeSource } from '${SOURCE_ALIAS}';

const source = createEmscEarthquakeSource();
window.__runEmscRelay = async () => {
  try {
    const rows = await source.getSnapshot();
    return { ok: true, count: rows.length, sample: rows.slice(0, 2) };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
};
window.__emscRelayReady = true;
`;

const isDirect = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.origin === FDSN_ORIGIN && parsed.pathname === FDSN_PATH;
  } catch {
    return false;
  }
};

/**
 * @param {string} url
 * @returns {{target: string|null, isRelay: boolean}}
 */
function parseRelay(url) {
  try {
    const parsed = new URL(url);
    return {
      target:
        parsed.pathname === RELAY_PATH ? parsed.searchParams.get('url') : null,
      isRelay: parsed.pathname === RELAY_PATH,
    };
  } catch {
    return { target: null, isRelay: false };
  }
}

async function startPreview() {
  const root = await makeFixtureRoot('gev-emsc-relay-');
  await writeFile(
    path.join(root, 'index.html'),
    '<!doctype html><title>EMSC relay preview</title><script type="module" src="/main.js"></script>',
  );
  await writeFile(path.join(root, 'main.js'), FIXTURE_MAIN);
  const config = {
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
    plugins: [upstreamRelayProxy()],
    resolve: {
      alias: {
        [SOURCE_ALIAS]: path.join(
          REPO_ROOT,
          'src/layers/emscSeismic/source.js',
        ),
      },
    },
  };
  await build({
    ...config,
    build: { outDir: path.join(root, 'dist'), emptyOutDir: true },
  });
  const server = await preview({
    ...config,
    preview: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  const address = server.httpServer.address();
  if (!address || typeof address === 'string')
    throw new Error('preview server did not expose a TCP port');
  return {
    root,
    server,
    origin: `http://127.0.0.1:${address.port}`,
  };
}

async function runMode(page, mode, state) {
  state.direct = [];
  state.directResponses = [];
  state.relay = [];
  state.relayResponses = [];
  state.requestFailures = [];
  const result = await page.evaluate(() => window.__runEmscRelay());
  // Give the response event a turn to record the relay status.
  await new Promise((done) => setTimeout(done, 150));
  assert.equal(
    result?.ok,
    true,
    `${mode}: source failed: ${result?.error || 'no result'}`,
  );
  assert.equal(state.direct.length, 1, `${mode}: direct request count`);
  if (mode === 'cors')
    assert.ok(
      state.requestFailures.length >= 1,
      `${mode}: the direct request was not refused by the browser`,
    );
  if (mode === '429')
    assert.ok(
      state.directResponses.includes(429),
      `${mode}: direct answer was not the forced 429`,
    );
  assert.ok(state.relay.length >= 1, `${mode}: relay was not requested`);
  assert.ok(
    state.relayResponses.some(({ status }) => status === 200 || status === 204),
    `${mode}: relay returned no successful provider response (${state.relayResponses
      .map(({ status }) => status)
      .join(',')})`,
  );
  for (const attempt of state.relay) {
    assert.ok(
      attempt.target?.startsWith(`${FDSN_ORIGIN}${FDSN_PATH}?`),
      `${mode}: relay target is the FDSN query`,
    );
  }
  console.log(
    C.green(
      `PASS ${mode}: direct -> /api/upstream -> SeismicPortal (${result.count} rows)`,
    ),
  );
  return { mode, count: result.count };
}

async function main() {
  let fixture;
  let browser;
  try {
    fixture = await startPreview();
    browser = await puppeteer.launch({
      headless: true,
      executablePath: chromeExecutablePath(),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
      ],
      protocolTimeout: TIMEOUT_MS,
    });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.goto(fixture.origin, {
      waitUntil: 'networkidle0',
      timeout: TIMEOUT_MS,
    });
    await page.waitForFunction(() => window.__emscRelayReady === true, {
      timeout: TIMEOUT_MS,
    });
    await page.setRequestInterception(true);

    let mode = 'cors';
    const state = {
      direct: [],
      directResponses: [],
      relay: [],
      relayResponses: [],
      requestFailures: [],
    };
    page.on('request', async (request) => {
      const url = request.url();
      if (isDirect(url)) {
        state.direct.push(url);
        if (mode === 'cors') {
          // A 200 without CORS is a real browser CORS refusal; the source
          // must catch the TypeError and take its relay branch.
          await request.respond({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
          });
        } else {
          // A transient direct answer; the source must retry the relay.
          await request.respond({
            status: 429,
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Content-Type': 'text/plain',
              'Retry-After': '1',
            },
            body: 'rate limited',
          });
        }
        return;
      }
      const relay = parseRelay(url);
      if (relay.isRelay) {
        state.relay.push(relay);
        await request.continue();
        return;
      }
      await request.continue();
    });
    page.on('requestfailed', (request) => {
      if (isDirect(request.url())) state.requestFailures.push(request.url());
    });
    page.on('response', (response) => {
      if (isDirect(response.url()))
        state.directResponses.push(response.status());
      const relay = parseRelay(response.url());
      if (relay.isRelay)
        state.relayResponses.push({
          status: response.status(),
          target: relay.target,
        });
    });

    const results = [];
    // CORS first: the page can be reused, and each source call is independent.
    mode = 'cors';
    results.push(await runMode(page, 'cors', state));
    mode = '429';
    results.push(await runMode(page, '429', state));

    assert.deepEqual(pageErrors, [], 'no uncaught page errors');
    console.log(
      C.green(
        `PASS EMSC relay integration: ${results
          .map(({ mode: name, count }) => `${name} ${count} rows`)
          .join(' · ')}`,
      ),
    );
  } finally {
    await browser?.close().catch(() => {});
    await fixture?.server.close().catch(() => {});
    if (fixture?.root)
      await rm(fixture.root, { recursive: true, force: true }).catch(() => {});
  }
}

try {
  await main();
} catch (error) {
  console.error(
    C.red(`EMSC relay integration failed: ${error?.message || error}`),
  );
  if (error?.stack) console.error(C.dim(error.stack));
  process.exitCode = 1;
}
