import "dotenv/config";
import { logFailure } from "./errors";
import { validateSecrets } from "../pin";
import { databaseConfig } from "../databaseConfig";
import { startupConfig } from "./startup";

const timer = setTimeout(() => {
  logFailure("startup.timeout");
  process.exit(1);
}, 120000);

let stage = "configuration";
async function main() {
  const port = startupConfig(process.env);
  stage = "databaseConfig";
  databaseConfig();
  stage = "serverKeys";
  validateSecrets();
  stage = "dependencies";
  const { startServer } = await import("./server");
  stage = "readiness";
  await startServer(port);
  clearTimeout(timer);
}

main().catch(error => {
  logFailure("startup." + (error?.code === "EADDRINUSE" ? "portInUse" : stage));
  process.exit(1);
});
