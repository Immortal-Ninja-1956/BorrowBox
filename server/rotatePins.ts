import { checkStoredSecrets } from "./pinMaintenance";
import { closeDbConnection } from "./db";

// Deliberately use only explicitly supplied process settings, never load .env.
async function main() {
  const mode = process.argv[2];
  if (mode !== "check" && mode !== "migrate" && mode !== "rollback-legacy") {
    throw new Error("Invalid mode");
  }
  const counts = await checkStoredSecrets(mode);
  console.log({ mode, ...counts });
}

main().catch(() => {
  console.error("PIN maintenance failed. Keep writes paused and verify configuration, keys and data.");
  process.exitCode = 1;
}).finally(closeDbConnection);
