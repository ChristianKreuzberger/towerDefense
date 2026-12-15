import { createGameApi } from "@tower-defense/transport/game-api";
import { diagnostics } from "./diagnostics";

// Runs the game "server" inside the page for static hosting (GitHub Pages); no network involved.
const handle = createGameApi(diagnostics.createHostLogger());

export function localRequest(method: string, path: string, body?: unknown): { ok: boolean; text: string } {
  const { pathname, searchParams } = new URL(path, "http://local");
  try {
    const result = handle({ method, pathname, searchParams, body: body ?? {} });
    return { ok: result.status >= 200 && result.status < 300, text: JSON.stringify(result.payload) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unexpected-error";
    diagnostics.recordError("local-host-error", message, { method, pathname });
    return { ok: false, text: JSON.stringify({ ok: false, error: "bad-request", message }) };
  }
}
