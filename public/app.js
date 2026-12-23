import { deletePhoto, listPhotos, savePhoto } from "/creations.js";

const $ = (id) => document.getElementById(id);
const INVITE_KEY = "zunoza-invite";

// The free allowance starts again at midnight UTC; show that in the person's own time.
const resetTime = () =>
  new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const RATIOS = { square: "1", tall: "3 / 4", wide: "4 / 3" };
const UPLOAD_SIDE = 512;

const MODES = {
  new: {
    label: "What should the photo show?",
    example: "A cup of chai by a rainy window, warm morning light",
    button: "Make photo",
    busy: "Making your photo…",
  },
  edit: {
    label: "What should change?",
    example: "Make the background a beach at sunset",
    button: "Edit photo",
    busy: "Editing your photo…",
  },
};

const MESSAGES = {
  bad_request: () => "Please describe the photo in up to 500 letters.",
  real_person: () => "ZUNOZA can't make photos of real people or known characters. Remove the name and describe the look instead, like \"a stylish young man in sunglasses\".",
  not_allowed: () => "This idea may be unsafe, such as nudity or violence. Please try a different one.",
  fake_edit: () => "ZUNOZA can't change a real person's face, what they were doing, who they were with, or put them at a famous place. Try the background, light, colours or clothes instead.",
  child_edit: () => "ZUNOZA can't change the body or clothes of anyone who may be under 18. Try the background or light instead.",
  no_photo: () => "Please choose a photo first.",
  bad_photo: () => "This photo can't be opened. Please try another one, such as a JPG or PNG.",
  your_limit: () => `You have used all your photos for today. You get more at ${resetTime()}.`,
  app_limit: () => `Today's free photos are finished for everyone. More come at ${resetTime()}.`,
  photo_failed: () => "The photo didn't work this time. Please try again.",
  offline: () => "No connection. Check your internet and try again.",
};

let invite = null;
let left = 0;
let busy = false;
let source = null; // The photo to edit: { image, width, height }
let shown = null;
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
  shown = photo;
  $("frame").style.aspectRatio = photo.ratio ?? RATIOS[photo.shape];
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
        if (photo.shape) {
          setMode("new");
          $("prompt").value = photo.prompt;
          document.querySelector(`[name=shape][value=${photo.shape}]`).checked = true;
        }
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

const currentMode = () => document.querySelector("[name=mode]:checked").value;

function setMode(mode) {
  document.querySelector(`[name=mode][value=${mode}]`).checked = true;
  $("picker").hidden = mode !== "edit";
  $("shapes").hidden = mode === "edit";
  $("prompt-label").textContent = MODES[mode].label;
  $("prompt").placeholder = MODES[mode].example;
  $("make").textContent = MODES[mode].button;
  $("photo-error").textContent = "";
}

// Shrinks the photo to the size the photo AI accepts. Redrawing it also drops hidden details
// such as the place where it was taken.
async function setSource(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, UPLOAD_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    if (Math.min(canvas.width, canvas.height) < 64) throw new Error("too narrow");
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.92);
    source = { image: url.split(",")[1], width: canvas.width, height: canvas.height };
    $("source").src = url;
    $("source").hidden = false;
    $("pick-text").textContent = "Choose another photo";
    $("photo-error").textContent = "";
  } catch {
    $("photo-error").textContent = MESSAGES.bad_photo();
  }
}

async function makePhoto() {
  const prompt = $("prompt").value.trim();
  if (busy || !prompt) return;
  const mode = currentMode();
  if (mode === "edit" && !source) {
    $("photo-error").textContent = MESSAGES.no_photo();
    return;
  }
  const shape = document.querySelector("[name=shape]:checked").value;
  const look = mode === "edit" ? { ratio: `${source.width} / ${source.height}` } : { shape };
  const request = mode === "edit" ? { prompt, ...source } : { prompt, shape };

  busy = true;
  $("make").disabled = true;
  $("photo-error").textContent = "";
  $("frame").style.aspectRatio = look.ratio ?? RATIOS[shape];
  $("making").textContent = MODES[mode].busy;
  $("photo").removeAttribute("src");
  $("result").hidden = false;
  $("result").classList.add("busy");
  $("result").scrollIntoView({ block: "nearest" });

  try {
    const body = await api(mode === "edit" ? "/api/edits" : "/api/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    const image = body.image ?? body.result?.image;
    if (!image) throw new Error("photo_failed");
    const photo = { prompt, ...look, blob: toBlob(image), madeAt: Date.now() };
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
$("edit-this").onclick = async () => {
  if (busy) return;
  setMode("edit");
  $("prompt").value = "";
  await setSource(shown.blob);
  $("picker").scrollIntoView({ block: "center" });
  $("prompt").focus({ preventScroll: true });
};
$("file").onchange = () => {
  if ($("file").files[0]) setSource($("file").files[0]);
};
document.querySelectorAll("[name=mode]").forEach((radio) => (radio.onchange = () => setMode(radio.value)));

// An invite link carries its code after "#", which browsers never send to the server.
const linked = new URLSearchParams(location.hash.slice(1)).get("invite");
if (linked) history.replaceState(null, "", "/");
const saved = linked ?? localStorage.getItem(INVITE_KEY);
if (saved) signIn(saved);
else $("welcome").hidden = false;
