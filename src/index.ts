import { checkIdea } from "./safety";
import { findInvite, photosToday, releasePhoto, reserveNeurons, reservePhoto, type Invite } from "./limits";

const PHOTO_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const MAX_PROMPT = 500;
const MAX_BODY_BYTES = 8_000;

// Every shape fits in four 512px tiles, so each photo costs the same (about 104 neurons).
const SHAPES = {
  square: { width: 1024, height: 1024 },
  tall: { width: 768, height: 1024 },
  wide: { width: 1024, height: 768 },
} as const;

const SAFETY_NEURONS = 15;
const PHOTO_NEURONS = 105;
// Cloudflare gives 10,000 neurons a day for free. Stopping short of that keeps the app at $0
// even if the account is ever moved to a paid plan.
const DAILY_NEURONS = 9_500;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function isShape(value: unknown): value is keyof typeof SHAPES {
  return typeof value === "string" && Object.hasOwn(SHAPES, value);
}

async function readRequest(request: Request): Promise<{ prompt: string; shape: keyof typeof SHAPES } | null> {
  if (Number(request.headers.get("Content-Length") ?? Infinity) > MAX_BODY_BYTES) return null;
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) return null;
  const { prompt, shape } = body as Record<string, unknown>;
  if (typeof prompt !== "string" || !isShape(shape)) return null;
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.length > MAX_PROMPT) return null;
  return { prompt: trimmed, shape };
}

async function makePhoto(request: Request, env: Env, invite: Invite): Promise<Response> {
  const input = await readRequest(request);
  if (!input) return fail(400, "bad_request");

  const day = new Date().toISOString().slice(0, 10);
  if (!(await reservePhoto(env.DB, day, invite))) return fail(429, "your_limit");

  let made = false;
  try {
    if (!(await reserveNeurons(env.DB, day, SAFETY_NEURONS, DAILY_NEURONS))) return fail(429, "app_limit");
    const verdict = await checkIdea(env.AI, input.prompt);
    if (verdict !== "ok") return fail(422, verdict);
    if (!(await reserveNeurons(env.DB, day, PHOTO_NEURONS, DAILY_NEURONS))) return fail(429, "app_limit");

    const { width, height } = SHAPES[input.shape];
    const form = new FormData();
    form.append("prompt", input.prompt);
    form.append("width", String(width));
    form.append("height", String(height));
    // A Response serialises the form and supplies the multipart boundary the model needs.
    const multipart = new Response(form);

    // The raw response is passed straight through: decoding the image here would use up
    // the free plan's 10 ms of CPU time.
    const photo = await env.AI.run(
      PHOTO_MODEL,
      { multipart: { body: multipart.body!, contentType: multipart.headers.get("Content-Type")! } },
      { returnRawResponse: true },
    );
    if (!photo.ok) {
      console.error(JSON.stringify({ event: "photo_failed", status: photo.status, detail: (await photo.text()).slice(0, 300) }));
      return fail(502, "photo_failed");
    }

    made = true;
    return new Response(photo.body, {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "photo_error", message: String(error) }));
    return fail(502, "photo_failed");
  } finally {
    if (!made) await releasePhoto(env.DB, day, invite.code);
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const invite = await findInvite(env.DB, request.headers.get("X-Invite"));
    if (!invite) return fail(401, "invite_needed");

    if (pathname === "/api/me" && request.method === "GET") {
      const used = await photosToday(env.DB, new Date().toISOString().slice(0, 10), invite.code);
      return Response.json(
        { left: Math.max(0, invite.daily_limit - used), limit: invite.daily_limit },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (pathname === "/api/photos" && request.method === "POST") return makePhoto(request, env, invite);
    return fail(404, "not_found");
  },
} satisfies ExportedHandler<Env>;
