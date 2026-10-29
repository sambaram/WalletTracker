import { runDisposableVerification } from "./verify-disposable-db";

async function main() {
  console.log("Starting verification against isolated ephemeral instance on port 5499...");
  const result = await runDisposableVerification({
    host: "127.0.0.1",
    port: 5499,
    user: "cadelyt_test_admin",
  });
  console.log("Verification finished with result:");
  console.log(JSON.stringify(result, null, 2));
  if (!result.success) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Verification runner threw error:", err);
  process.exit(1);
});
