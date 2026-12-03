export class SupabaseRpcError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "SupabaseRpcError";
  }
}

/**
 * Small server-only PostgREST RPC client.
 * The secret/service-role key must never be shipped to a browser.
 */
export class SupabaseRpcClient {
  private readonly baseUrl: string;

  constructor(
    supabaseUrl: string,
    private readonly secretKey: string
  ) {
    const parsedUrl = new URL(supabaseUrl);
    if (parsedUrl.protocol !== "https:" && parsedUrl.hostname !== "localhost") {
      throw new Error("SUPABASE_URL must use HTTPS outside localhost.");
    }
    if (!secretKey.trim()) {
      throw new Error("A Supabase server secret is required.");
    }
    this.baseUrl = parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, "");
  }

  async rpc<T>(
    functionName: string,
    args: Record<string, unknown>
  ): Promise<T> {
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(functionName)) {
      throw new Error("Invalid Supabase RPC function name.");
    }

    const headers: Record<string, string> = {
      apikey: this.secretKey,
      "content-type": "application/json",
      "accept-profile": "public",
      "content-profile": "public"
    };
    // Opaque sb_secret_* keys are API keys, not JWTs. Legacy service_role
    // keys are JWTs and still need the Authorization header.
    if (!this.secretKey.startsWith("sb_secret_")) {
      headers.authorization = "Bearer " + this.secretKey;
    }

    const response = await fetch(
      this.baseUrl + "/rest/v1/rpc/" + encodeURIComponent(functionName),
      {
        method: "POST",
        headers,
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(15_000)
      }
    );

    const responseText = await response.text();
    if (!response.ok) {
      let message = "Supabase RPC failed with HTTP " + response.status;
      let code: string | undefined;
      try {
        const payload = JSON.parse(responseText) as {
          message?: string;
          code?: string;
        };
        if (payload.message) message = payload.message.slice(0, 400);
        if (payload.code) code = payload.code;
      } catch {
        // Do not echo arbitrary response bodies into application logs.
      }
      throw new SupabaseRpcError(message, response.status, code);
    }

    if (!responseText) return null as T;
    return JSON.parse(responseText) as T;
  }
}
