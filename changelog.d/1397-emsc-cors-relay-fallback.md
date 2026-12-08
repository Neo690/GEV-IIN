- The **Earthquakes (EMSC)** layer reaches SeismicPortal again when the
  provider omits its CORS headers. The direct FDSN read stays first; when the
  browser refuses it, or the provider answers 429, 502, 503 or 504, the layer
  retries the same bounded query through the app's own `/api/upstream` relay.
  The Node server pins `www.seismicportal.eu/fdsnws/event/1/query` by origin and
  path (only the window query moves), both mobile shells add that host to their
  fixed upstream list, and the relay keeps an FDSN `204` as an empty snapshot
  rather than an unparsable empty body. The live canary now treats the relay's
  transient failures as EMSC's external evidence and drops the special
  browser-direct probe, so an outage stays EXTERNAL while an app-side failure
  still fails the gate. A browser integration gate builds a minimal local
  preview, forces the direct read to fail with a real CORS refusal and with a
  429, and proves the resulting `/api/upstream` request reaches SeismicPortal.
