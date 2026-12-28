import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";

export interface ConsoleAuthUser {
  sub: string;
  email?: string;
}

export type ConsoleAuthedRequest = Request & {
  consoleUser?: ConsoleAuthUser;
};

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface JwtPayload {
  sub?: string;
  email?: string;
  exp?: number;
  aud?: string;
}

interface JwkEntry {
  kid?: string;
  kty?: string;
  alg?: string;
  [key: string]: unknown;
}

let cachedJwks: { fetchedAt: number; keys: JwkEntry[] } | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000;

function getSupabaseBaseUrl(): string | null {
  const raw = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || "").trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

export function isConsoleAuthEnabled(): boolean {
  if (env.NODE_ENV === "test") return false;
  return Boolean(getSupabaseBaseUrl() || env.SUPABASE_JWT_SECRET?.trim());
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  return JSON.parse(json) as T;
}

async function fetchJwks(baseUrl: string): Promise<JwkEntry[]> {
  const now = Date.now();
  if (cachedJwks && now - cachedJwks.fetchedAt < JWKS_TTL_MS) {
    return cachedJwks.keys;
  }
  const res = await fetch(`${baseUrl}/auth/v1/.well-known/jwks.json`);
  if (!res.ok) {
    throw new Error(`Failed to fetch Supabase JWKS (HTTP ${res.status})`);
  }
  const body = (await res.json()) as { keys?: JwkEntry[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedJwks = { fetchedAt: now, keys };
  return keys;
}

export async function verifySupabaseJwt(token: string): Promise<JwtPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  let header: JwtHeader;
  let payload: JwtPayload;
  try {
    header = decodeBase64UrlJson<JwtHeader>(headerB64);
    payload = decodeBase64UrlJson<JwtPayload>(payloadB64);
  } catch {
    return null;
  }

  if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
    return null;
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = Buffer.from(sigB64, "base64url");

  if (header.alg === "HS256" && env.SUPABASE_JWT_SECRET?.trim()) {
    const expected = crypto
      .createHmac("sha256", env.SUPABASE_JWT_SECRET.trim())
      .update(signingInput)
      .digest();
    if (expected.length !== signature.length) return null;
    return crypto.timingSafeEqual(expected, signature) ? payload : null;
  }

  const baseUrl = getSupabaseBaseUrl();
  if (!baseUrl) return null;

  try {
    const keys = await fetchJwks(baseUrl);
    const jwk =
      keys.find((k) => (header.kid ? k.kid === header.kid : true)) ?? keys[0];
    if (!jwk) return null;

    const publicKey = crypto.createPublicKey({
      key: jwk as crypto.JsonWebKey,
      format: "jwk",
    });

    const isEs256 = header.alg === "ES256";
    const ok = crypto.verify(
      "sha256",
      Buffer.from(signingInput),
      isEs256 ? { key: publicKey, dsaEncoding: "ieee-p1363" } : publicKey,
      signature
    );
    return ok ? payload : null;
  } catch {
    return null;
  }
}

export async function requireConsoleAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isConsoleAuthEnabled()) {
    next();
    return;
  }

  const authHeader = req.header("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Missing Supabase session token",
    });
    return;
  }

  const payload = await verifySupabaseJwt(match[1].trim());
  if (!payload?.sub) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Invalid or expired Supabase session token",
    });
    return;
  }

  (req as ConsoleAuthedRequest).consoleUser = {
    sub: payload.sub,
    email: payload.email,
  };
  next();
}
