import {
  createGdeltLayer,
  createGdeltSource,
} from '../../layers/gdelt/index.js';

/** Wire the GDELT 2.0 event layer to its same-origin source. */
export function createApplicationGdelt({ source = createGdeltSource() } = {}) {
  return createGdeltLayer({ source });
}
