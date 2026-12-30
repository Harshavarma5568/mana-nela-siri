import { currentDevice, deviceCookie, push } from "./push.js";
import {uploads} from "./uploads.js";
import { Router, json, type Request, type RequestHandler, type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import cors from "cors";
import { business } from "./business.js";
import { operations } from "./orders.js";
import { catalogue } from "./catalogue.js";
import { z } from "zod";
import { env } from "../config/env.js";
import { digest, csrf, validCsrf, email, newPassword, ownerPolicy, type Policy } from "./security.js";
import { audit, authenticate, changePassword, login, logout } from "./service.js";

const password = z.string().min(1).max(256);
const signOut = z.strictObject({ endpointHash: z.string().regex(/^[a-f0-9]{64}$/).optional() });
const deviceCookieLifetime = 400 * 24 * 60 * 60 * 1000;
const credentials = z.strictObject({ email, password });
const change = z.strictObject({ currentPassword: password, newPassword });

function cookie(req: Request, policy: Policy) {
  const prefix = policy.cookie + "=";
  const values = req.get("cookie")?.split(";").map(v => v.trim()).filter(v => v.startsWith(prefix));
  if (values?.length !== 1) return;
  const token = values[0].slice(prefix.length);
  return /^[\w-]{43}$/.test(token) ? token : undefined;
}

function options(policy: Policy) {
  return { secure: policy.secure, httpOnly: true, sameSite: "strict" as const,
    path: policy.secure ? "/" : "/api/admin" };
}

function limit(count: number, windowMs: number) {
  return rateLimit({
    windowMs, limit: count, standardHeaders: "draft-8", legacyHeaders: false,
    handler: async (req, res, next) => {
      try {
        // Log once per throttling window without recording the address.
        const info = (req as Request & { rateLimit?: { used: number } }).rateLimit;
        if (info?.used === count + 1) await audit("RATE_LIMITED");
        res.status(429).json({ status: "unauthorized" });
      } catch (error) { next(error); }
    },
  });
}

// Mount inside the origin-checked admin router. Only an active database OWNER
// reaches the next handler. Mutations also require the session-bound header.
export function requireOwner(policy: Policy): RequestHandler {
  return async (req, res, next) => {
    const token = cookie(req, policy);
    if (!token) {
      res.status(401).json({ status: "unauthorized" });
      return;
    }
    if (!["GET","HEAD"].includes(req.method) && !validCsrf(token, req.get("X-Admin-CSRF"))) {
      await audit("CSRF_DENIED");
      res.status(403).json({ status: "unauthorized" });
      return;
    }
    const session = await authenticate(token, policy, !/^\/notifications\/inbox(?:\/|$)/i.test(req.path));
    if (session.status !== "active") {
      res.clearCookie(policy.cookie, options(policy));
      res.status(session.status === "forbidden" ? 403 : 401)
        .json({ status: session.status === "expired" ? "expired" : "unauthorized" });
      return;
    }
    res.locals.owner = session;
    next();
  };
}

export function adminRouter(policy = ownerPolicy(env)) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.vary("Origin");
    next();
  });
  if (!policy) {
    router.use((_req, res) => { res.status(503).json({ status: "unauthorized" }); });
    return router;
  }
  router.use(limit(90, 60000));
  router.use(async (req, res, next) => {
    // Browsers can omit Origin on same-origin GET. Accept only a matching
    // Referer with same-origin fetch metadata for that read-only case.
    const origin = req.get("origin");
    const sameRead = !origin && req.method === "GET" && req.get("sec-fetch-site") === "same-origin" &&
      req.get("referer")?.startsWith(policy.origin + "/");
    if (origin !== policy.origin && !sameRead) {
      await audit("ORIGIN_DENIED");
      res.status(403).json({ status: "unauthorized" });
      return;
    }
    next();
  });
  router.use(cors({ origin: policy.origin, credentials: true,
    methods: ["GET","POST"], allowedHeaders: ["Content-Type","X-Admin-CSRF"] }));
  router.use("/settings", json({limit:"20kb",inflate:false}));
  router.use("/catalogue", json({ limit: "32kb", inflate: false }));
  router.use(json({ limit: "4kb", inflate: false }));
  router.all(["/login", "/session", "/logout", "/password"], (req, res, next) => {
    if (Object.keys(req.query).length ||
        (req.path.toLowerCase().startsWith("/logout") && req.body !== undefined &&
         !signOut.safeParse(req.body).success)) {
      res.status(400).json({ error: "INVALID_INPUT" });
      return;
    }
    next();
  });
  router.post("/login", limit(5, 15 * 60000), async (req, res) => {
    if (!req.is("application/json") || req.get("X-Admin-CSRF") !== "login") {
      await audit("CSRF_DENIED");
      res.status(403).json({ status: "unauthorized" });
      return;
    }
    const parsed = credentials.safeParse(req.body);
    const result = parsed.success && await login(parsed.data.email, parsed.data.password, policy, cookie(req, policy));
    if (!result) {
      if (!parsed.success) await audit("LOGIN_FAILED");
      res.status(401).json({ status: "unauthorized" });
      return;
    }
    res.cookie(policy.cookie, result.token, { ...options(policy), expires: result.absolute });
    res.json({ status: "active", ownerId: result.ownerId, role: "owner",
      expiresAt: result.expiresAt, csrfToken: csrf(result.token) });
  });

  router.use(requireOwner(policy));
  router.use("/notifications/push", limit(20, 60000), (req,res,next) => {
    res.locals.deviceId = currentDevice(req, policy);
    res.locals.setDevice = (id: string | null) => {
      if (!id) res.clearCookie(deviceCookie(policy), options(policy));
      else res.cookie(deviceCookie(policy), id, { ...options(policy), maxAge: deviceCookieLifetime });
    };
    res.locals.sessionHash = digest(cookie(req,policy)!);
    next();
  }, push);
  router.get("/session", (req, res) => {
    res.json({ ...res.locals.owner, csrfToken: csrf(cookie(req, policy)!) });
  });
  router.post("/logout", async (req, res) => {
    const { endpointHash } = signOut.parse(req.body ?? {});
    await logout(res.locals.owner.ownerId, cookie(req, policy)!, currentDevice(req, policy), endpointHash);
    res.clearCookie(deviceCookie(policy), options(policy));
    res.clearCookie(policy.cookie, options(policy));
    res.json({ status: "unauthorized" });
  });
  router.post("/password", limit(5, 15 * 60000), async (req, res) => {
    const parsed = change.safeParse(req.body);
    if (!parsed.success || !await changePassword(res.locals.owner.ownerId, cookie(req, policy)!,
        parsed.data.currentPassword, parsed.data.newPassword)) {
      res.status(400).json({ error: "PASSWORD_CHANGE_REJECTED" });
      return;
    }
    res.clearCookie(policy.cookie, options(policy));
    res.json({ status: "unauthorized" });
  });

  router.use(business);
  router.use(operations);
  router.use(uploads);
  router.use(catalogue);
  router.use((_req, res) => { res.status(404).json({ status: "unauthorized" }); });
  const safeError: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error?.status >= 400 && error?.status < 500 ? 400 : 503)
      .json({ status: "unauthorized" });
  };
  router.use(safeError);
  return router;
}
