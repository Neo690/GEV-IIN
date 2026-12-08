import { createBikeshareLayer } from '../../layers/bikeshare/index.js';
import * as render from '../../renderGovernor.js';
import * as sprites from '../../data/spriteOrder.js';
import * as picking from '../../data/pickRegistry.js';
import * as overlays from '../../overlays/worldOverlay.js';

/** Construct one layer using the application scene owners, surface services
 * and a supplied source. The validated floor cache keeps stations on streets
 * under photoreal 3D tiles instead of on a roof or a coarse mesh tile. */
export function createApplicationBikeshare({ surface, source }) {
  return createBikeshareLayer({
    source,
    services: {
      render,
      sprites,
      picking,
      overlays,
      ...(surface?.controlServices ? { ground: surface.controlServices } : {}),
    },
  });
}
