// Proves sign-in, reading the app's synced data and playback in a browser. It only ever reads.
const CLIENT_ID = "727841200186-dsg7ov9g78h176lesq9r147qcsqs6mgt.apps.googleusercontent.com";
const YOUTUBE = "https://www.googleapis.com/auth/youtube.readonly";
const DRIVE = "https://www.googleapis.com/auth/drive.appdata";
const PAGE = location.origin + location.pathname;
const SAMPLE_VIDEO = "M7lc1UVf-VE";

const element = (id) => document.getElementById(id);
const say = (id, text) => { element(id).textContent = text; };
let token = null;
let firstChannel = null;

const load = (src) => new Promise((resolve, reject) => {
  const script = document.createElement("script");
  script.src = src;
  script.onload = resolve;
  script.onerror = () => reject(new Error(`โหลด ${new URL(src).host} ไม่ได้`));
  document.head.append(script);
});

async function get(url) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(`${response.status} ${problem?.error?.message ?? ""}`.trim());
  }
  return response.json();
}

/** Null when this Google Cloud client sees no such file. The app uses the oldest one too. */
async function readDriveFile(name) {
  const query = new URLSearchParams({
    spaces: "appDataFolder", q: `name = '${name}'`, orderBy: "createdTime", fields: "files(id)",
  });
  const { files } = await get(`https://www.googleapis.com/drive/v3/files?${query}`);
  return files.length ? get(`https://www.googleapis.com/drive/v3/files/${files[0].id}?alt=media`) : null;
}

async function showDrive(granted) {
  if (!granted.includes(DRIVE)) {
    say("drive-result", "ไม่ผ่าน: ยังไม่ได้อนุญาต Google Drive ล็อกอินอีกครั้งแล้วติ๊กช่อง Google Drive ด้วย");
    return;
  }
  say("drive-result", "กำลังอ่าน…");
  try {
    const [library, positions] = await Promise.all([readDriveFile("library.json"), readDriveFile("positions.json")]);
    if (!library) {
      say("drive-result", "ไม่พบข้อมูลจากแอป ถ้าเปิดซิงก์ในแอปไว้แล้วด้วยบัญชีนี้ แปลว่าเว็บมองไม่เห็นข้อมูลของแอป");
      return;
    }
    const sources = library.sources ?? [];
    const categories = library.categories ?? [];
    firstChannel = sources.map((source) => source.id).find((id) => id.startsWith("UC")) ?? null;
    say("drive-result", [
      "ผ่าน: เห็นข้อมูลชุดเดียวกับแอป",
      `ช่องและเพลย์ลิสต์ ${sources.length} รายการ`,
      `หมวดหมู่ ${categories.length} หมวด${categories.length ? `: ${categories.map((category) => category.name).join(", ")}` : ""}`,
      `คลิปที่จำตำแหน่งไว้ ${Object.keys(positions?.byVideo ?? {}).length} คลิป`,
    ].join("\n"));
  } catch (error) {
    say("drive-result", `ไม่ผ่าน: ${error.message}`);
  }
}

async function signedIn(answer) {
  token = answer.access_token;
  const granted = (answer.scope ?? "").split(" ");
  say("sign-in-result", `ผ่าน: ล็อกอินแล้ว สิทธิ์อยู่ได้ ${Math.round(answer.expires_in / 60)} นาที`);
  say("renew-result", "พร้อมลอง");
  element("renew").disabled = false;
  await showDrive(granted);
  say("play-result", granted.includes(YOUTUBE) ? "พร้อมเล่น" : "ยังไม่ได้อนุญาต YouTube จะเล่นคลิปตัวอย่างแทน");
  element("play").disabled = false;
}

/** The newest video of the first channel, so that reading YouTube is tried too. */
async function pickVideo() {
  if (!firstChannel) return { id: SAMPLE_VIDEO, note: "คลิปตัวอย่าง" };
  try {
    const query = new URLSearchParams({ part: "snippet", playlistId: `UU${firstChannel.slice(2)}`, maxResults: "1" });
    const { items } = await get(`https://www.googleapis.com/youtube/v3/playlistItems?${query}`);
    if (!items?.length) return { id: SAMPLE_VIDEO, note: "คลิปตัวอย่าง เพราะช่องแรกไม่มีคลิป" };
    return { id: items[0].snippet.resourceId.videoId, note: items[0].snippet.title };
  } catch (error) {
    return { id: SAMPLE_VIDEO, note: `คลิปตัวอย่าง เพราะอ่าน YouTube ไม่ได้ (${error.message})` };
  }
}

async function play() {
  element("play").disabled = true;
  say("play-result", "กำลังเปิด…");
  const video = await pickVideo();
  element("player-box").hidden = false;
  try {
    const ready = new Promise((resolve) => { window.onYouTubeIframeAPIReady = resolve; });
    await load("https://www.youtube.com/iframe_api");
    await ready;
  } catch (error) {
    say("play-result", `ไม่ผ่าน: ${error.message}`);
    element("play").disabled = false;
    return;
  }
  say("play-result", `${video.note}\nกดเล่นในกรอบวิดีโอ`);
  new YT.Player("player", {
    videoId: video.id,
    playerVars: { playsinline: 1, origin: location.origin },
    events: {
      onStateChange: ({ data }) => {
        if (data === YT.PlayerState.PLAYING) say("play-result", `ผ่าน: กำลังเล่น ${video.note}`);
      },
      onError: ({ data }) => say("play-result", `ไม่ผ่าน: YouTube แจ้งรหัส ${data}`),
    },
  });
}

function renew() {
  const state = crypto.randomUUID();
  sessionStorage.setItem("renew-state", state);
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: PAGE, response_type: "token", scope: `${YOUTUBE} ${DRIVE}`, prompt: "none", state,
  })}`);
}

/** True when the page was opened by Google with an answer to renew(). */
function cameBack() {
  const answer = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
  if (!answer.access_token && !answer.error) return false;
  history.replaceState(null, "", PAGE);
  const expected = sessionStorage.getItem("renew-state");
  sessionStorage.removeItem("renew-state");
  if (!expected || answer.state !== expected) return false;
  if (answer.error) {
    say("renew-result", `ไม่ผ่าน: Google ตอบว่า ${answer.error} ล็อกอินด้วยปุ่มข้อ 1 ได้ตามปกติ`);
    return false;
  }
  signedIn(answer).then(() => say("renew-result", "ผ่าน: ต่ออายุได้เองโดยไม่ต้องกดยืนยัน"));
  return true;
}

async function start() {
  if (!CLIENT_ID) {
    say("sign-in-result", "ยังไม่พร้อม: รอรหัสล็อกอินสำหรับเว็บจาก Google Cloud");
    return;
  }
  const renewed = cameBack();
  try {
    await load("https://accounts.google.com/gsi/client");
  } catch (error) {
    say("sign-in-result", `ไม่ผ่าน: ${error.message}`);
    return;
  }
  const client = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: `${YOUTUBE} ${DRIVE}`,
    callback: (answer) => {
      if (answer.error) say("sign-in-result", `ไม่ผ่าน: ${answer.error}`);
      else signedIn(answer);
    },
    error_callback: (error) => say("sign-in-result", `ไม่ผ่าน: ${error.type === "popup_closed" ? "ปิดหน้าต่างก่อนล็อกอินเสร็จ" : error.type === "popup_failed_to_open" ? "เบราว์เซอร์ไม่ให้เปิดหน้าต่างล็อกอิน" : error.type}`),
  });
  element("sign-in").disabled = false;
  element("sign-in").onclick = () => client.requestAccessToken();
  if (!renewed) say("sign-in-result", "พร้อมล็อกอิน");
}

element("play").onclick = play;
element("renew").onclick = renew;
start();
