import { request } from "node:http";
import type { IncomingMessage } from "node:http";
export function runtimeTransportError(error: NodeJS.ErrnoException): Error {
  if (!['ECONNREFUSED', 'ENOENT'].includes(error.code ?? '')) return error;
  return new Error('This terminal process is no longer reachable. It may have ended during a host restart. Open a new terminal in this workspace; the saved terminal record and files are retained.', { cause: error });
}
export async function body(request: IncomingMessage, limit = 65536): Promise<Record<string, unknown>> {
  let size = 0; const parts: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error("Request too large");
    parts.push(Buffer.from(chunk));
  }
  const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid request body");
  return value as Record<string, unknown>;
}
export function rpc<T>(socketPath: string, token: string, path: string, data?: unknown): Promise<T> {
  const payload = data === undefined ? undefined : JSON.stringify(data);
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: data === undefined ? "GET" : "POST", headers: {
      authorization: `Bearer ${token}`, "content-type": "application/json",
      "content-length": Buffer.byteLength(payload ?? ''),
    } }, response => {
      let size = 0; const parts: Buffer[] = [];
      // Two fully styled 400x200 buffers plus bounded scrollback can exceed 8 MiB in JSON.
      response.on("data", chunk => { size += chunk.length; if (size > 16 * 1024 * 1024) req.destroy(new Error("Runtime response too large")); else parts.push(Buffer.from(chunk)); });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const value = JSON.parse(Buffer.concat(parts).toString("utf8"));
          if (response.statusCode !== 200) reject(new Error(value.error ?? "Runtime request failed"));
          else resolve(value as T);
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error("Runtime timed out")));
    req.on("error", error => reject(runtimeTransportError(error)));
    req.end(payload);
  });
}
