import { describe, it, expect } from "vitest";
import {
  getAuthBaseOrigin,
  getAuthCallbackUrl,
  isLocalhost,
  isProductionHostname,
  PRODUCTION_ORIGIN,
  AUTH_CALLBACK_PATH,
} from "./auth-origin";

describe("auth-origin helper", () => {
  it("correctly identifies localhost hostnames", () => {
    expect(isLocalhost("localhost")).toBe(true);
    expect(isLocalhost("127.0.0.1")).toBe(true);
    expect(isLocalhost("[::1]")).toBe(true);
    expect(isLocalhost("subdomain.localhost")).toBe(true);
    expect(isLocalhost("cadelyt.com")).toBe(false);
    expect(isLocalhost("preview-123.vercel.app")).toBe(false);
  });

  it("correctly identifies production hostnames", () => {
    expect(isProductionHostname("cadelyt.com")).toBe(true);
    expect(isProductionHostname("www.cadelyt.com")).toBe(true);
    expect(isProductionHostname("staging.cadelyt.com")).toBe(false);
    expect(isProductionHostname("preview.vercel.app")).toBe(false);
  });

  it("resolves exact localhost origin in local development", () => {
    const custom = { origin: "http://localhost:3000", hostname: "localhost" };
    expect(getAuthBaseOrigin(custom)).toBe("http://localhost:3000");
    expect(getAuthCallbackUrl(custom)).toBe(`http://localhost:3000${AUTH_CALLBACK_PATH}`);

    const viteCustom = { origin: "http://localhost:5173", hostname: "localhost" };
    expect(getAuthCallbackUrl(viteCustom)).toBe(`http://localhost:5173${AUTH_CALLBACK_PATH}`);
  });

  it("resolves production origin on canonical production domains", () => {
    const prodCustom = { origin: "https://cadelyt.com", hostname: "cadelyt.com" };
    expect(getAuthBaseOrigin(prodCustom)).toBe(PRODUCTION_ORIGIN);
    expect(getAuthCallbackUrl(prodCustom)).toBe(`${PRODUCTION_ORIGIN}${AUTH_CALLBACK_PATH}`);

    const wwwCustom = { origin: "https://www.cadelyt.com", hostname: "www.cadelyt.com" };
    expect(getAuthBaseOrigin(wwwCustom)).toBe(PRODUCTION_ORIGIN);
    expect(getAuthCallbackUrl(wwwCustom)).toBe(`${PRODUCTION_ORIGIN}${AUTH_CALLBACK_PATH}`);
  });

  it("dynamically preserves Vercel Preview origins without guessing or hardcoding", () => {
    const preview1 = {
      origin: "https://entire-page-pixel-catcher-git-migration-vercel-preview-20261029.vercel.app",
      hostname: "entire-page-pixel-catcher-git-migration-vercel-preview-20261029.vercel.app",
    };
    expect(getAuthBaseOrigin(preview1)).toBe(preview1.origin);
    expect(getAuthCallbackUrl(preview1)).toBe(`${preview1.origin}${AUTH_CALLBACK_PATH}`);

    const preview2 = {
      origin: "https://preview-deploy-xyz.vercel.app",
      hostname: "preview-deploy-xyz.vercel.app",
    };
    expect(getAuthBaseOrigin(preview2)).toBe(preview2.origin);
    expect(getAuthCallbackUrl(preview2)).toBe(`${preview2.origin}${AUTH_CALLBACK_PATH}`);
  });

  it("is SSR safe when window is undefined", () => {
    expect(() => getAuthBaseOrigin()).not.toThrow();
    expect(() => getAuthCallbackUrl()).not.toThrow();
    expect(getAuthCallbackUrl()).toContain(AUTH_CALLBACK_PATH);
  });
});

