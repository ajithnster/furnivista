/** Write the catalogue database's seed (the cost sheet's materials, parts, prices and designer sizes):
 *    node tools/workstation-bom/export-seed.ts > server/officein_catalog_seed.json */
import { catalogSeed } from '../../openPlan3D/src/lib/workstation/workstationBom.ts';

process.stdout.write(JSON.stringify(catalogSeed(), null, 1) + '\n');
