import { runBuild, runPlan, runValidate } from "./pipeline.js";

const [, , command = "plan", batchPath] = process.argv;

async function main() {
  if (command === "validate") {
    await runValidate(batchPath);
    return;
  }

  if (command === "plan") {
    await runPlan(batchPath);
    return;
  }

  if (command === "build") {
    await runBuild(batchPath);
    return;
  }

  console.error(`Unknown command: ${command}`);
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
