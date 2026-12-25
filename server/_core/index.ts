import "dotenv/config";
import { logFailure } from "./errors";
import { validateSecrets } from "../pin";
import { databaseConfig } from "../databaseConfig";
import { startupConfig } from "./startup";

const timer = setTimeout(() => {
  logFailure("startup.timeout");
  process.exit(1);
}, 120000);

async function main() {
  const port = startupConfig(process.env);
  databaseConfig();
  validateSecrets();
  const { startServer } = await import("./server");
  await startServer(port);
  clearTimeout(timer);
}

main().catch(() => {
  logFailure("startup");
  process.exit(1);
});
