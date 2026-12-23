import { deletePhoto, listPhotos, savePhoto } from "/creations.js";

const $ = (id) => document.getElementById(id);
const INVITE_KEY = "zunoza-invite";

// The free allowance starts again at midnight UTC; show that in the person's own time.
const resetTime = () =>
  new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const MESSAGES = {
  bad_request: () => "Please describe the photo in up to 500 letters.",
  real_person: () => "ZUNOZA can't make photos of real people or known characters. Remove the name and describe the look instead, like \"a stylish young man in sunglasses\".",
  not_allowed: () => "This idea may be unsafe, such as nudity or violence. Please try a different one.",
  your_limit: () => `You have used all your photos for today. You get more at ${resetTime()}.`,
  app_limit: () => `Today's free photos are finished for everyone. More come at ${resetTime()}.`,
  photo_failed: () => "The photo didn't work this time. Please try again.",
  offline: () => "No connection. Check your internet and try again.",
};

let invite = null;
let left = 0;
let busy = false;
let shownUrl = null;
let gridUrls = [];

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { ...options, headers: { ...options.headers, "X-Invite": invite } });
  } catch {
    throw new Error("offline");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "photo_failed");
  return body;
}

function setLeft(count) {
  left = count;
  $("left").textContent = `${left} ${left === 1 ? "photo" : "photos"} left today`;
  $("left").hidden = false;
}

function toBlob(base64) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const type = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0x52 ? "image/webp" : "image/jpeg";
  return new Blob([bytes], { type });
}

const fileName = ({ prompt, blob }) => {
  const words = prompt.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? ["photo"];
  return `zunoza-${words.slice(0, 5).join("-")}.${blob.type.split("/")[1].replace("jpeg", "jpg")}`;
};

function showPhoto(photo) {
  if (shownUrl) URL.revokeObjectURL(shownUrl);
  shownUrl = URL.createObjectURL(photo.blob);
  $("frame").className = photo.shape;
  $("photo").src = shownUrl;
  $("photo").alt = photo.prompt;
  $("download").href = shownUrl;
  $("download").download = fileName(photo);
  $("result").hidden = false;
}

async function showCreations() {
  const photos = await listPhotos().catch(() => []);
  gridUrls.forEach((url) => URL.revokeObjectURL(url));
  gridUrls = [];
  $("creations").hidden = photos.length === 0;
  $("grid").replaceChildren(
    ...photos.map((photo) => {
      const url = URL.createObjectURL(photo.blob);
      gridUrls.push(url);

      const image = Object.assign(new Image(), { src: url, alt: photo.prompt });
      const openButton = Object.assign(document.createElement("button"), { type: "button", className: "open" });
      openButton.append(image);
      openButton.onclick = () => {
        if (busy) return;
        $("prompt").value = photo.prompt;
        document.querySelector(`[name=shape][value=${photo.shape}]`).checked = true;
        showPhoto(photo);
        $("result").scrollIntoView({ block: "start" });
      };

      const save = Object.assign(document.createElement("a"), { className: "button", href: url, download: fileName(photo), textContent: "Download" });
      const remove = Object.assign(document.createElement("button"), { type: "button", className: "delete", textContent: "Delete" });
      remove.setAttribute("aria-label", `Delete: ${photo.prompt}`);
      // The first tap asks, the second deletes, because a deleted photo cannot be brought back.
      remove.onclick = async () => {
        if (remove.textContent === "Delete") {
          remove.textContent = "Sure?";
          setTimeout(() => (remove.textContent = "Delete"), 4000);
          return;
        }
        await deletePhoto(photo.id);
        await showCreations();
      };

      const row = Object.assign(document.createElement("div"), { className: "row" });
      row.append(save, remove);
      const item = document.createElement("li");
      item.append(openButton, row);
      return item;
    }),
  );
}

async function makePhoto() {
  const prompt = $("prompt").value.trim();
  if (busy || !prompt) return;
  const shape = document.querySelector("[name=shape]:checked").value;

  busy = true;
  $("make").disabled = true;
  $("photo-error").textContent = "";
  $("frame").className = shape;
  $("photo").removeAttribute("src");
  $("result").hidden = false;
  $("result").classList.add("busy");
  $("result").scrollIntoView({ block: "nearest" });

  try {
    const body = await api("/api/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, shape }),
    });
    const image = body.image ?? body.result?.image;
    if (!image) throw new Error("photo_failed");
    const photo = { prompt, shape, blob: toBlob(image), madeAt: Date.now() };
    setLeft(Math.max(0, left - 1));
    showPhoto(photo);
    // If this browser can't save (private mode, full storage), the photo can still be downloaded.
    await savePhoto(photo).catch(() => {});
    await showCreations();
  } catch (error) {
    $("result").hidden = true;
    if (error.message === "invite_needed") return signOut();
    if (error.message === "your_limit") setLeft(0);
    $("photo-error").textContent = (MESSAGES[error.message] ?? MESSAGES.photo_failed)();
    $("photo-error").scrollIntoView({ block: "nearest" });
  } finally {
    busy = false;
    $("make").disabled = false;
    $("result").classList.remove("busy");
  }
}

function signOut(message = "") {
  localStorage.removeItem(INVITE_KEY);
  $("create").hidden = true;
  $("left").hidden = true;
  $("welcome").hidden = false;
  $("invite-error").textContent = message;
}

async function signIn(code) {
  invite = code;
  try {
    const me = await api("/api/me");
    localStorage.setItem(INVITE_KEY, code);
    setLeft(me.left);
    $("welcome").hidden = true;
    $("create").hidden = false;
    await showCreations();
  } catch (error) {
    if (error.message === "invite_needed") return signOut("That invite code doesn't work. Please check it.");
    $("welcome").hidden = false;
    $("invite").value = code;
    $("invite-error").textContent = MESSAGES.offline();
  }
}

$("invite-form").onsubmit = (event) => {
  event.preventDefault();
  signIn($("invite").value.trim());
};
$("photo-form").onsubmit = (event) => {
  event.preventDefault();
  makePhoto();
};
$("again").onclick = makePhoto;

// An invite link carries its code after "#", which browsers never send to the server.
const linked = new URLSearchParams(location.hash.slice(1)).get("invite");
if (linked) history.replaceState(null, "", "/");
const saved = linked ?? localStorage.getItem(INVITE_KEY);
if (saved) signIn(saved);
else $("welcome").hidden = false;
