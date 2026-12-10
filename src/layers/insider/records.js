/**
 * Form 4 insider rows shared by the server proxy and the browser.
 *
 * Tracefour supplies one prepared row per open-market transaction, so the
 * browser only validates the payload before replacing the list. The family is
 * non-spatial by design: the filings carry company and officer names but no
 * coordinates, so nothing is drawn on the globe.
 */

/** Hard ceiling on rows kept from one snapshot. */
export const MAX_INSIDER_FILINGS = 400;

function asText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text || null;
}

function asFinite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Validate the proxy payload in the browser. Rows with no id are dropped; a
 * payload that is not a rows array fails the whole snapshot so the layer keeps
 * its last good list.
 * @param {unknown} payload
 * @returns {Array<object>|null}
 */
export function normalizeInsiderPayload(payload) {
  const rows = payload?.rows;
  if (!Array.isArray(rows)) return null;
  const out = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = asText(raw.id);
    if (!id) continue;
    out.push({
      id,
      formType: asText(raw.formType),
      company: asText(raw.company),
      insider: asText(raw.insider),
      issuerCik: asText(raw.issuerCik),
      insiderCik: asText(raw.insiderCik),
      filedAt: asFinite(raw.filedAt),
      filedDay: asText(raw.filedDay),
      filingUrl: asText(raw.filingUrl),
    });
    if (out.length >= MAX_INSIDER_FILINGS) break;
  }
  return out;
}
