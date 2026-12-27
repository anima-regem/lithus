import { execFile } from "node:child_process";
import { createLithusServer } from "./server.js";

async function main(): Promise<void> {
  const port = process.env.PORT === undefined ? undefined : Number(process.env.PORT);
  const dashboardPort = process.env.DASHBOARD_PORT === undefined ? undefined : Number(process.env.DASHBOARD_PORT);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error("PORT must be an integer from 1 to 65535");
  }
  if (dashboardPort !== undefined && (!Number.isInteger(dashboardPort) || dashboardPort < 1 || dashboardPort > 65535)) {
    throw new Error("DASHBOARD_PORT must be an integer from 1 to 65535");
  }
  const server = createLithusServer({ port, dashboardPort });
  const status = await server.start();
  const dashboardUrl = `http://127.0.0.1:${status.dashboardPort}`;
  console.log(`Lithus dashboard: ${dashboardUrl}`);
  console.log(`Phone TLS connection: ${status.lanIp}:${status.port}. Open the dashboard for the pairing QR and key.`);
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
