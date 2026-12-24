import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";

const app = createApp();

app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, nodeEnv: env.NODE_ENV, pepperVersion: env.UNVECTOR_PEPPER_VERSION },
    "UnVector API listening"
  );
});
