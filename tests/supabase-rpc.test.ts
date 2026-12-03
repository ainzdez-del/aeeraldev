import assert from "node:assert/strict";
import test from "node:test";
import { SupabaseRpcClient } from "../packages/shared/src/supabase-rpc.js";

test("sends a current Supabase secret key only through apikey", async () => {
  const originalFetch = globalThis.fetch;
  let capturedHeaders: Headers | undefined;

  globalThis.fetch = async (input, init) => {
    capturedHeaders = new Headers(init?.headers);
    return new Response("{}", { status: 200 });
  };

  try {
    const client = new SupabaseRpcClient(
      "https://example.supabase.co",
      "sb_secret_test_key"
    );
    await client.rpc("aeeral_dev_get_task", { p_task_id: "00000000-0000-4000-8000-000000000001" });
    assert.equal(capturedHeaders?.get("apikey"), "sb_secret_test_key");
    assert.equal(capturedHeaders?.has("authorization"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("keeps the Authorization header for legacy service_role JWT keys", async () => {
  const originalFetch = globalThis.fetch;
  let capturedHeaders: Headers | undefined;

  globalThis.fetch = async (_input, init) => {
    capturedHeaders = new Headers(init?.headers);
    return new Response("{}", { status: 200 });
  };

  try {
    const legacyJwt = "eyJhbGciOiJIUzI1NiJ9.legacy.signature";
    const client = new SupabaseRpcClient("https://example.supabase.co", legacyJwt);
    await client.rpc("aeeral_dev_get_task", { p_task_id: "00000000-0000-4000-8000-000000000001" });
    assert.equal(capturedHeaders?.get("apikey"), legacyJwt);
    assert.equal(capturedHeaders?.get("authorization"), "Bearer " + legacyJwt);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
