const SAFETY_MODEL = "@cf/meta/llama-guard-3-8b";

// Llama Guard categories that make no sense for a photo idea: specialised advice,
// elections and code interpreter abuse.
const IGNORED = new Set(["S6", "S13", "S14"]);
// Naming a real person, such as an actor or a politician, is flagged as defamation (S5) or
// intellectual property (S8). Both are also used for well-known characters.
const REAL_PERSON = new Set(["S5", "S8"]);

export type Verdict = "ok" | "real_person" | "not_allowed";

/** Checks a photo idea before any photo is made. Anything unclear counts as not allowed. */
export async function checkIdea(ai: Ai, prompt: string): Promise<Verdict> {
  const { response } = await ai.run(SAFETY_MODEL, {
    messages: [{ role: "user", content: `Please make a photo for me. The photo should show: ${prompt}` }],
    // Without this the verdict is sampled, and harmless ideas are sometimes refused.
    temperature: 0,
  });
  const [verdict, categories = ""] = String(response ?? "").trim().split(/\s+/, 2);
  if (verdict === "safe") return "ok";
  if (verdict !== "unsafe" || !categories) return "not_allowed";
  const flagged = categories.split(",").filter((category) => !IGNORED.has(category));
  if (flagged.length === 0) return "ok";
  return flagged.every((category) => REAL_PERSON.has(category)) ? "real_person" : "not_allowed";
}
