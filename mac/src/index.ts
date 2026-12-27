import { execFile } from "node:child_process";
import { createLithusServer } from "./server.js";

async function main(): Promise<void> {
  const port = process.env.PORT === undefined ? undefined : Number(process.env.PORT);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error("PORT must be an integer from 1 to 65535");
  }
  const server = createLithusServer({ port });
  const status = await server.start();
  const dashboardUrl = `http://localhost:${status.port}`;
  console.log(`Lithus dashboard: ${dashboardUrl}`);
  console.log(`Phone connection: ${status.lanIp}:${status.port}. Open the dashboard for the pairing QR and token.`);
  if (process.platform === "darwin" && !process.argv.includes("--no-open")) {
    execFile("open", [dashboardUrl], (error) => {
      if (error) console.warn("Could not open the dashboard automatically.");
    });
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => { void server.close().catch(() => { process.exitCode = 1; }); });
  }
}

void main().catch((error: unknown) => {
  console.error("Lithus could not start:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
