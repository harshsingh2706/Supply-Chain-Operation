import "dotenv/config";
import { pool } from "../src/db";
import { seedDatabase } from "../src/lib/seed";

/** Loads the reproducible synthetic dataset: `npm run db:seed -- [seed] [shipmentCount]` */
async function main() {
  const [seed, shipmentCount] = process.argv.slice(2).map(Number);
  const result = await seedDatabase({ ...(Number.isFinite(seed) ? { seed } : {}), ...(Number.isFinite(shipmentCount) ? { shipmentCount } : {}) });
  console.log("Seeded synthetic dataset:", result);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
