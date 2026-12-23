import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import worker from "../src/index";

const testEnv = env as any;
const today = () => new Date().toISOString().slice(0, 10);
let verdict: string;
let photoStatus: number;
let photosMade: number;
let rawAnswer: boolean;
let editVerdict: string;
let sentForm: FormData;

const AI = {
  async run(model: string, input: any) {
    if (model.includes("llama-guard")) return { response: verdict };
    if (model.includes("gemma")) return { choices: [{ message: { content: editVerdict } }] };
    const { body, contentType } = input.multipart;
    sentForm = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
    photosMade++;
    if (!rawAnswer) return { image: "aGk=" };
    return Response.json({ image: "aGk=" }, { status: photoStatus });
  },
};

const call = (path: string, code: string | null, body?: unknown) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = code ? { "X-Invite": code } : {};
  if (text) headers["Content-Length"] = String(text.length);
  const request = new Request(`https://zunoza.test${path}`, { method: text ? "POST" : "GET", headers, body: text });
  return (worker as any).fetch(request, { ...testEnv, DB: testEnv.DB, AI }) as Promise<Response>;
};
const make = (code = "good", prompt = "a cat", shape = "square") => call("/api/photos", code, { prompt, shape });
const left = async () => ((await (await call("/api/me", "good")).json()) as any).left;

beforeEach(async () => {
  verdict = "\n\nsafe";
  photoStatus = 200;
  photosMade = 0;
  rawAnswer = true;
  editVerdict = "OK";
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  await testEnv.DB.batch([
    testEnv.DB.prepare("DELETE FROM usage"),
    testEnv.DB.prepare("DELETE FROM spend"),
    testEnv.DB.prepare("DELETE FROM invites"),
    testEnv.DB.prepare("INSERT INTO invites (code, label, daily_limit, active) VALUES ('good', 'a', 2, 1), ('off', 'b', 2, 0)"),
  ]);
});

test("only active invites get in", async () => {
  for (const code of [null, "wrong", "off"]) expect((await make(code as any)).status).toBe(401);
  expect(photosMade).toBe(0);
});

test("returns the photo and counts it", async () => {
  const response = await make();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ image: "aGk=" });
  expect(await left()).toBe(1);
});

test("accepts an answer that is already decoded", async () => {
  rawAnswer = false;
  const response = await make();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ image: "aGk=" });
});

test("stops at the personal limit, also when requests arrive together", async () => {
  const statuses = (await Promise.all([make(), make(), make(), make()])).map((r) => r.status).sort();
  expect(statuses).toEqual([200, 200, 429, 429]);
  expect(photosMade).toBe(2);
});

test("stops before the free allowance runs out", async () => {
  await testEnv.DB.prepare("INSERT INTO spend VALUES (?, 9400)").bind(today()).run();
  const response = await make();
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({ error: "app_limit" });
  expect(photosMade).toBe(0);
  expect(await left()).toBe(2);
});

test.each(["\n\nunsafe\nS4", "\n\nunsafe\nS6,S12", "unsafe", "", "maybe"])("refuses the idea on verdict %j", async (answer) => {
  verdict = answer;
  expect((await make()).status).toBe(422);
  expect(photosMade).toBe(0);
  expect(await left()).toBe(2);
});

test.each([
  ["\n\nunsafe\nS5", "real_person"],
  ["\n\nunsafe\nS6,S8", "real_person"],
  ["\n\nunsafe\nS5,S12", "not_allowed"],
])("says why on verdict %j", async (answer, error) => {
  verdict = answer;
  expect(await (await make()).json()).toEqual({ error });
  expect(photosMade).toBe(0);
});

test("gives the try back when the photo fails", async () => {
  photoStatus = 500;
  expect((await make()).status).toBe(502);
  expect(await left()).toBe(2);
});

test("rejects bad input", async () => {
  expect((await make("good", "  ")).status).toBe(400);
  expect((await make("good", "x".repeat(501))).status).toBe(400);
  expect((await make("good", "a cat", "toString")).status).toBe(400);
  expect(await left()).toBe(2);
});

const JPEG = "/9j/4AAQ";
const edit = (change: Record<string, unknown> = {}) =>
  call("/api/edits", "good", { prompt: "make the background a beach", image: JPEG, width: 512, height: 341, ...change });

test("sends the uploaded photo to be edited, keeping its shape", async () => {
  expect((await edit()).status).toBe(200);
  expect([sentForm.get("width"), sentForm.get("height")]).toEqual(["1024", "688"]);
  expect((sentForm.get("input_image_0") as unknown as File).size).toBe(6);
  expect(await left()).toBe(1);
  expect(await testEnv.DB.prepare("SELECT neurons FROM spend").first("neurons")).toBe(137);
});

test.each([
  ["FAKE", "fake_edit"],
  ["CHILD", "child_edit"],
  ["SEXUAL", "not_allowed"],
  ["HARMFUL", "not_allowed"],
  ["OK, sure", "not_allowed"],
])("refuses an edit on verdict %s", async (answer, error) => {
  editVerdict = answer;
  const response = await edit();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error });
  expect(photosMade).toBe(0);
  expect(await left()).toBe(2);
});

test("rejects uploads that are not a small JPEG", async () => {
  for (const change of [{ image: "iVBORw0K" }, { image: "/9j/<x>" }, { image: undefined }, { width: 2000 }, { height: 1.5 }]) {
    expect((await edit(change)).status).toBe(400);
  }
  expect((await edit({ image: JPEG + "A".repeat(400_000) })).status).toBe(400);
});
