import {copy} from "./locale.js";

const stages = {
  module: ["正在打开房间", "Opening the room"],
  graphics: ["正在启动本机画面", "Starting graphics on this device"],
  assets: ["正在准备厂区、装备与声音", "Preparing the factory, equipment and audio"],
  infected: ["正在准备感染者与战役场景", "Preparing the infected and campaign scenes"],
  lighting: ["正在准备首帧光影", "Preparing lighting for the first frame"],
};

const places = {
  1: ["assets/briefing/chapter-1.webp", "维修车间 · 备用机组", "Workshop · Backup generator",
    "墙上的备用机组牌下是一台黄色发电机。", "A yellow generator beneath the workshop’s backup power sign."],
  2: ["assets/briefing/chapter-2.webp", "备件库 · ROVER 记录箱", "Parts store · ROVER recorder",
    "金属工具箱放在备件库的货架上。", "The metal recorder case on a shelf in the parts store."],
  3: ["assets/briefing/chapter-3.webp", "编组场 · 集合门", "Marshalling yard · Muster gate",
    "两座铁路话机夹着夜间编组场的集合门。", "Two railway call stations flank the muster gate in the night yard."],
  recovering: ["assets/foyer.jpg", "正在恢复原房间", "Rejoining your room",
    "断电厂区内的走廊。", "A corridor inside the darkened factory."],
  duel: ["assets/foyer.jpg", "厂区 · 临窗走廊", "Factory · Window corridor",
    "厂房走廊一侧是破损的窗玻璃，头顶垂着电线。", "Broken windows line the factory corridor beneath hanging cables."],
};

let active = null;
const byId = id => document.getElementById(id);

function updateMeter(session) {
  const count = session.groupsDone + Number(session.deviceReady) + Number(session.campaignReady);
  const total = session.groups + (session.mode === "coop" ? 3 : 2);
  session.meter.max = total;
  session.meter.value = count;
  const progress = count + " / " + total;
  // Only the phase is announced live. Each real completion is still available
  // as native progress information without interrupting the invitation form.
  copy(session.count, "已完成 " + progress + " 项准备", progress + " preparation tasks complete");
  copy(session.meter, "已完成 " + progress + " 项准备", progress + " preparation tasks complete", "ariaValueText");
}

export function beginRoomLoading(chapter = 1, mode = "coop") {
  if (active) endRoomLoading();
  if (mode !== "coop" && mode !== "duel") return;
  const panel = byId("room-loading"), figure = byId("room-load-landmark");
  const image = byId("room-load-image");
  const place = places[mode === "duel" ? "duel" : [1,2,3].includes(chapter) ? chapter : "recovering"];
  const session = {
    mode, panel, figure, image, meter:byId("room-load-meter"), count:byId("room-load-count"),
    groups:mode === "coop" ? 6 : 5, groupsDone:0, deviceReady:false, campaignReady:false,
  };
  active = session;
  copy(image,place[3],place[4],"alt");
  copy(byId("room-load-place"),place[1],place[2]);
  image.src = place[0];
  panel.hidden = figure.hidden = false;
  roomLoadingStage("module");
}

export function roomLoadingStage(stage) {
  const current = active;
  if (!current || !Object.hasOwn(stages,stage)) return;
  if (stage === "infected" && current.mode !== "coop") return;
  if (stage === "assets") current.deviceReady = true;
  if (stage === "lighting" && current.mode === "coop") current.campaignReady = true;
  current.panel.dataset.stage = stage;
  copy(byId("room-load-stage"),...stages[stage]);
  updateMeter(current);
}

export function loadRoomAssetBatch(work) {
  const session = active;
  if (!session) return Promise.all(work);
  session.groups = work.filter(job => job != null).length;
  updateMeter(session);
  return Promise.all(work.map(job => {
    if (job == null) return job;
    return Promise.resolve(job).then(result => {
      if (active === session) {
        session.groupsDone++;
        updateMeter(session);
      }
      return result;
    });
  }));
}

export function endRoomLoading() {
  if (!active) return;
  const {panel,figure,image} = active;
  active = null;
  panel.hidden = figure.hidden = true;
  delete panel.dataset.stage;
  // This still is needed only while the WebGPU scene warms up. In particular
  // avoid retaining a 1080p decoded image beside the playable GPU scene.
  image.removeAttribute("src");
}
