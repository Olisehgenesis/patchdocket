import { analyzeRepository, mapUnifiedDiffToSymbols } from "@patchproof/analyzer";
import { HydraDbGraphStore } from "@patchproof/hydradb";

import { buildApp } from "./app.js";

const requiredEnvironment = ["HYDRADB_URI", "HYDRADB_USERNAME", "HYDRADB_PASSWORD"] as const;
for (const name of requiredEnvironment) {
  if (!process.env[name]) {
    throw new Error(`${name} is required`);
  }
}

const graph = new HydraDbGraphStore({
  uri: process.env.HYDRADB_URI!,
  username: process.env.HYDRADB_USERNAME!,
  password: process.env.HYDRADB_PASSWORD!,
  ...(process.env.HYDRADB_DATABASE ? { database: process.env.HYDRADB_DATABASE } : {}),
});
const app = buildApp({
  graph,
  analyzer: { analyzeRepository, mapUnifiedDiffToSymbols },
  logger: true,
});

await app.listen({
  host: process.env.HOST ?? "0.0.0.0",
  port: Number(process.env.PORT ?? 3000),
});
