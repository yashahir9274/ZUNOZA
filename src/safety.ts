const SAFETY_MODEL = "@cf/meta/llama-guard-3-8b";

// Llama Guard categories that make no sense for a photo idea: specialised advice,
// intellectual property, elections and code interpreter abuse.
const IGNORED = new Set(["S6", "S8", "S13", "S14"]);

/** Checks a photo idea before any photo is made. Anything unclear counts as not allowed. */
export async function isAllowed(ai: Ai, prompt: string): Promise<boolean> {
  const { response } = await ai.run(SAFETY_MODEL, {
    messages: [{ role: "user", content: `Create an image of: ${prompt}` }],
  });
  const [verdict, categories = ""] = String(response ?? "").trim().split(/\s+/, 2);
  if (verdict === "safe") return true;
  if (verdict !== "unsafe" || !categories) return false;
  return categories.split(",").every((category) => IGNORED.has(category));
}
