# CADELYT — GOOGLE OAUTH INVESTIGATION & RESOLUTION REPORT

**Document Path:** `docs/google-oauth-investigation-report.md`  
**Date:** November 7, 2026  
**Target Branch:** `migration/vercel-preview-20261029`  
**Commit SHA:** [`e52c7c5`](https://github.com/sambaram/entire-page-pixel-catcher/commit/e52c7c5)  
**Production Baseline:** `origin/main` at `21a2c0e` (Strictly Untouched)

---

## 1. Executive Summary & Root Cause

### Root Cause
When triggering Google OAuth (`supabase.auth.signInWithOAuth({ provider: 'google', ... })`), the browser is directed to Supabase GoTrue endpoint `/auth/v1/authorize?provider=google`.
Supabase GoTrue validates whether the Google OAuth provider is configured and enabled for the project (`zafbemoqtnhtbccubfgu`).
Because the Google provider is **not enabled** in the Supabase Dashboard, GoTrue returns:
```json
HTTP 400 Bad Request
{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}
```

Direct verification against the Staging Supabase Auth API:
```bash
$ curl -s "https://zafbemoqtnhtbccubfgu.supabase.co/auth/v1/authorize?provider=google"
{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}
```

---

## 2. Problem Categorization: Dashboard vs. Code

The issue was caused by **both** dashboard configuration and frontend code:

| Component | Status | Details |
| :--- | :--- | :--- |
| **Supabase Dashboard** | **Missing (Primary Blocker)** | Google OAuth provider toggle is disabled; Google Client ID and Secret are not configured in project `zafbemoqtnhtbccubfgu`. |
| **Google Cloud Console** | **Missing (External Prerequisite)** | Authorized Redirect URI (`https://zafbemoqtnhtbccubfgu.supabase.co/auth/v1/callback`) is not yet set up under an OAuth 2.0 Web Application client. |
| **Frontend Code (`auth.tsx`)** | **Defective (Now Fixed)** | `const GOOGLE_AUTH_ENABLED = false;` was hardcoded, hiding the button and blocking execution. Button lacked `type="button"`. Error toasts did not explain provider configuration status. |
| **Callback Flow (`auth.callback.tsx`)** | **Enhanced (Now Fixed)** | PKCE code exchange resolution now immediately captures `data.session` and routes without waiting for timeouts. |

---

## 3. Files Changed

1. **[`src/routes/auth.tsx`](file:///mnt/c/Users/Adm/Desktop/cadelyt-antigravity/src/routes/auth.tsx)**:
   - Changed `GOOGLE_AUTH_ENABLED` to be enabled by default and dynamically configurable via `VITE_GOOGLE_AUTH_ENABLED`.
   - Ensured `provider: "google"` is passed to `supabase.auth.signInWithOAuth`.
   - Verified that `redirectTo` points to dynamic `getAuthCallbackUrl()`.
   - Added `type="button"` and `disabled={busy}` to the "Continue with Google" button.
   - Added user-friendly toast handling when Supabase reports `validation_failed: Unsupported provider: provider is not enabled`.

2. **[`src/routes/auth.callback.tsx`](file:///mnt/c/Users/Adm/Desktop/cadelyt-antigravity/src/routes/auth.callback.tsx)**:
   - Added immediate session check on `exchangeCodeForSession` result (`exchangeData?.session`) to accelerate post-OAuth redirection.
   - Preserved error handling for query and fragment params (`error`, `error_description`, `access_denied`).

3. **[`src/test/auth.test.ts`](file:///mnt/c/Users/Adm/Desktop/cadelyt-antigravity/src/test/auth.test.ts)**:
   - Added test assertions for Google OAuth provider configuration, default enabled state, and graceful error formatting.

4. **[`src/test/auth.callback.test.ts`](file:///mnt/c/Users/Adm/Desktop/cadelyt-antigravity/src/test/auth.callback.test.ts)**:
   - Added tests for `access_denied` user cancellation from Google consent, code exchange resolution, and post-login route determination.

---

## 4. Exact Owner Action Required (Dashboard Configuration)

To enable live Google logins, the project owner must perform the following configuration:

### Step A: Google Cloud Console Configuration
1. Open [Google Cloud Console Credentials](https://console.cloud.google.com/apis/credentials).
2. Select or create your Google Cloud Project.
3. Configure the **OAuth consent screen** (App name: `CADELYT`, User support email, Authorized domains: `supabase.co`, `cadelyt.com`).
4. Click **Create Credentials** -> **OAuth client ID**:
   - Application type: **Web application**
   - Name: `CADELYT Web Client`
   - **Authorized redirect URIs** (CRITICAL):
     - Staging: `https://zafbemoqtnhtbccubfgu.supabase.co/auth/v1/callback`
     - Production: `https://jlocpfuhffavjrnqirnb.supabase.co/auth/v1/callback`
5. Click **Create** and copy the **Client ID** and **Client Secret**.

### Step B: Supabase Dashboard Configuration (Staging)
1. Open [Supabase Dashboard - Authentication Providers](https://supabase.com/dashboard/project/zafbemoqtnhtbccubfgu/auth/providers).
2. Click **Google**:
   - Toggle **Enable Google provider** to ON.
   - Paste the **Client ID** from Step A.
   - Paste the **Client Secret** from Step A.
   - Click **Save**.
3. Open [Supabase Dashboard - URL Configuration](https://supabase.com/dashboard/project/zafbemoqtnhtbccubfgu/auth/url-configuration):
   - **Site URL**: `https://entire-page-pixel-catcher-sambaram-s-projects.vercel.app` (or `https://cadelyt.com`)
   - **Redirect URLs (Allowlist)**: Add:
     - `http://localhost:3000/**`
     - `http://localhost:3000/auth/callback`
     - `https://*.vercel.app/**`
     - `https://*.vercel.app/auth/callback`
     - `https://cadelyt.com/auth/callback`
   - Click **Save**.

---

## 5. Live Verification Results

* **TypeScript Typecheck (`tsc --noEmit`):** Clean (0 errors).
* **Vitest Suite (`vitest run`):** 41/41 test files passed, 500/500 tests passed (100%).
* **Vite Production Build (`vite build`):** Clean build (client 1.34s, SSR 1.22s).
* **Live Vercel Preview Deployment:**
  - Deployment ID: `dpl_Apsv5anCNM3fGwZUuD3RkyoGQ5KL`
  - URL: `https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app`
  - Shareable Bypass Link: `https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app/?_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc`
* **Browser Flow Verifications:**
  - [step40-google-button-rendered.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step40-google-button-rendered.png): "Continue with Google" button is properly visible and styled.
  - [step41-google-provider-error-toast.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step41-google-provider-error-toast.png): Clicking Google button sends request to Supabase GoTrue endpoint, receiving the exact 400 provider validation error.
  - [step42-dashboard-authenticated.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step42-dashboard-authenticated.png): Email/password login remains 100% operational and redirects to `/dashboard`.
  - [step43-signout-and-guard.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step43-signout-and-guard.png): Sign out successfully terminates session; route guard redirects unauthenticated `/dashboard` attempts back to `/auth`.

---

## 6. Verification Status Confirmation

> [!IMPORTANT]
> In accordance with safety rules: **A successful Google OAuth sign-in has NOT been claimed because the Google OAuth credentials have not yet been configured in the Supabase Dashboard.** Once the owner completes Steps A and B above, Google OAuth will become immediately functional without further code changes.
