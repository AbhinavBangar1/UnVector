import { Router, type NextFunction, type Request, type Response } from "express";
import { runAllBenchmarks } from "../benchmarks/runner.js";

export const benchmarksRouter = Router();

benchmarksRouter.post(
  "/run",
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await runAllBenchmarks();
      res.json(report);
    } catch (err) {
      next(err);
    }
  }
);
