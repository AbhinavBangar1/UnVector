import { runAllBenchmarks } from "./runner.js";

runAllBenchmarks()
  .then((report) => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.allPassed) {
      process.exit(1);
    }
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
