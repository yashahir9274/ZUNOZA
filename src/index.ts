import { checkEdit, checkIdea, type Verdict } from "./safety";
import { findInvite, photosToday, releasePhoto, reserveNeurons, reservePhoto, type Invite } from "./limits";

const PHOTO_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const MAX_PROMPT = 500;
const MAX_BODY_BYTES = 400_000;

// Every output fits in four 512px tiles, so each photo costs the same (about 104 neurons).
const SHAPES = {
  square: { width: 1024, height: 1024 },
  tall: { width: 768, height: 1024 },
  wide: { width: 1024, height: 768 },
} as const;
const MAX_SIDE = 1024;
// The model only accepts reference photos up to this size. The browser shrinks them first.
const MAX_INPUT_SIDE = 512;

// Neurons set aside for each step, a little above what it really uses.
const COST = { ideaCheck: 15, editCheck: 25, photo: 105, edit: 112 };
// Cloudflare gives 10,000 neurons a day for free. Stopping short of that keeps the app at $0
// even if the account is ever moved to a paid plan.
const DAILY_NEURONS = 9_500;

interface Job {
  prompt: string;
  width: number;
  height: number;
  /** The photo to change, as a base64 JPEG. Missing when making a new photo. */
  image?: string;
}

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get("Content-Length") ?? Infinity) > MAX_BODY_BYTES) return null;
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
}

function readPrompt(value: unknown): string | null {
  const prompt = typeof value === "string" ? value.trim() : "";
  return prompt && prompt.length <= MAX_PROMPT ? prompt : null;
}

function readNewPhoto(body: Record<string, unknown>): Job | null {
  const prompt = readPrompt(body.prompt);
  const shape = body.shape;
  if (!prompt || typeof shape !== "string" || !Object.hasOwn(SHAPES, shape)) return null;
  return { prompt, ...SHAPES[shape as keyof typeof SHAPES] };
}

function readEdit(body: Record<string, unknown>): Job | null {
  const prompt = readPrompt(body.prompt);
  const { image, width, height } = body;
  // "/9j/" is how every JPEG starts in base64.
  if (!prompt || typeof image !== "string" || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)) return null;
  const isSide = (side: unknown): side is number => Number.isInteger(side) && (side as number) >= 64 && (side as number) <= MAX_INPUT_SIDE;
  if (!isSide(width) || !isSide(height)) return null;
  const scale = MAX_SIDE / Math.max(width, height);
  const outputSide = (side: number) => Math.max(256, Math.round((side * scale) / 16) * 16);
  return { prompt, image, width: outputSide(width), height: outputSide(height) };
}

async function runPhotoModel(ai: Ai, job: Job): Promise<Response> {
  const form = new FormData();
  form.append("prompt", job.prompt);
  form.append("width", String(job.width));
  form.append("height", String(job.height));
  if (job.image) {
    const bytes = Uint8Array.from(atob(job.image), (char) => char.charCodeAt(0));
    form.append("input_image_0", new Blob([bytes], { type: "image/jpeg" }), "photo.jpg");
  }
  // A Response serialises the form and supplies the multipart boundary the model needs.
  const multipart = new Response(form);
  // The raw response is passed straight through: decoding the image here would use up
  // the free plan's 10 ms of CPU time.
  const result: unknown = await ai.run(
    PHOTO_MODEL,
    { multipart: { body: multipart.body!, contentType: multipart.headers.get("Content-Type")! } },
    { returnRawResponse: true },
  );
  if (result instanceof Response) return result;
  // Now and then Workers AI ignores the option and hands back the decoded answer instead.
  if (typeof result === "object" && result !== null && "image" in result) return Response.json(result);
  throw new Error("The photo model returned no image");
}

async function makePhoto(env: Env, invite: Invite, job: Job): Promise<Response> {
  const day = new Date().toISOString().slice(0, 10);
  if (!(await reservePhoto(env.DB, day, invite))) return fail(429, "your_limit");

  let made = false;
  try {
    const checkCost = job.image ? COST.editCheck : COST.ideaCheck;
    if (!(await reserveNeurons(env.DB, day, checkCost, DAILY_NEURONS))) return fail(429, "app_limit");
    const verdict: Verdict = job.image ? await checkEdit(env.AI, job.prompt, job.image) : await checkIdea(env.AI, job.prompt);
    if (verdict !== "ok") return fail(422, verdict);

    const photoCost = job.image ? COST.edit : COST.photo;
    if (!(await reserveNeurons(env.DB, day, photoCost, DAILY_NEURONS))) return fail(429, "app_limit");
    const photo = await runPhotoModel(env.AI, job);
    if (!photo.ok) {
      console.error(JSON.stringify({ event: "photo_failed", status: photo.status, detail: (await photo.text()).slice(0, 300) }));
      return fail(502, "photo_failed");
    }

    made = true;
    return new Response(photo.body, {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "photo_error", message: String(error).slice(0, 300) }));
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
    const readJob = { "/api/photos": readNewPhoto, "/api/edits": readEdit }[pathname];
    if (!readJob || request.method !== "POST") return fail(404, "not_found");
    const body = await readBody(request);
    const job = body && readJob(body);
    return job ? makePhoto(env, invite, job) : fail(400, "bad_request");
  },
} satisfies ExportedHandler<Env>;
