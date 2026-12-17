import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const logger = {
  info: (msg: string, meta?: unknown) => console.log(`[info] ${new Date().toISOString()} ${msg}`, meta ?? ""),
  warn: (msg: string, meta?: unknown) => console.warn(`[warn] ${new Date().toISOString()} ${msg}`, meta ?? ""),
  error: (msg: string, meta?: unknown) => console.error(`[error] ${new Date().toISOString()} ${msg}`, meta ?? ""),
};

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** Wraps a route handler with logging and uniform JSON error responses. */
export function handle(name: string, fn: Handler): Handler {
  return async (req, ctx) => {
    const started = Date.now();
    try {
      const res = await fn(req, ctx);
      logger.info(`${req.method} ${name} -> ${res.status} (${Date.now() - started} ms)`);
      return res;
    } catch (e) {
      if (e instanceof ApiError) {
        logger.warn(`${req.method} ${name} -> ${e.status}: ${e.message}`);
        return Response.json({ error: e.message, details: e.details }, { status: e.status });
      }
      if (e instanceof ZodError) {
        logger.warn(`${req.method} ${name} -> 400 validation`);
        return Response.json(
          { error: "Validation failed", details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
          { status: 400 },
        );
      }
      logger.error(`${req.method} ${name} -> 500`, e);
      return Response.json({ error: "Internal server error" }, { status: 500 });
    }
  };
}

export const json = (data: unknown, init?: ResponseInit) => Response.json(data, init);
