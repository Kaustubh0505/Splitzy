import "dotenv/config";
import {
  requireDatabaseUri,
  inspectDatabase,
  databaseErrorMessage,
} from "../packages/application/src/index";
try {
  const report = await inspectDatabase(requireDatabaseUri());
  console.log(JSON.stringify(report, null, 2));
  if (report.indexes.status === "pending")
    console.log(
      "Connection and transactions verified. Run pnpm dev to initialize the empty database and its indexes, then rerun pnpm db:check.",
    );
  if (report.indexes.status === "missing") {
    console.error(
      "Required indexes are missing. Restart pnpm dev to initialize them, then rerun this check.",
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(databaseErrorMessage(error));
  process.exitCode = 1;
}
