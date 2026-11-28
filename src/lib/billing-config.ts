/**
 * Public treasury destination embedded in invoice metadata.
 *
 * This is an address, not a signing key. Keeping it in a client-safe module
 * lets pure billing tests and validation helpers run without importing the
 * payment verifier's server-only RPC graph.
 */
export const CADELYT_BILLING_ADDRESS = "5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz";
