import { chapterObjectives } from "./campaign-objective.js";
import { englishHud } from "./hud-english.js";
import { copy } from "./locale.js";

const chapters = [
  {
    title: ["厂区供电", "Restore power"],
    imageDescription: ["车间内的黄色备用发电机，机身旁悬着“备用机组”牌。", "A yellow generator beside the backup power sign in the workshop."],
    objective: ["和搭档去维修车间恢复供电。走廊右手的电缆检修间有一道通向装配间的侧门。", "Restore power in the workshop. The cable shop on the right has a side door into Assembly."],
  },
  {
    title: ["记录箱移交", "Deliver the recorder"],
    imageDescription: ["备件库里敞开的金属记录箱，箱内带有 ROVER 标牌。", "The open metal recorder case with its ROVER label in the parts store."],
    objective: ["去备件库取回 ROVER 记录箱，护送它穿过车间。抬箱的人需要搭档照看前路。", "Retrieve the ROVER recorder from the parts store and carry it through the workshop. Watch the way ahead for the carrier."],
  },
  {
    title: ["夜班编组场", "Night marshalling yard"],
    imageDescription: ["夜班编组场的集合门，两侧分别是手摇站和绿色话机。", "The yard muster gate with a crank station on the left and a green telephone on the right."],
    objective: ["走出厂房，穿过夜班编组场。看不清搭档时，留意铁轨之间传来的动静。", "Leave the factory and cross the night yard. When your partner slips out of sight, listen for movement between the tracks."],
  },
];
const ordinals = ["第一章", "第二章", "第三章"];
let manualChapter = null;
let displayedChapter = null;

function displayChapter(chapter) {
  if (displayedChapter === chapter) return;
  const selected = chapters[chapter - 1];
  const page = document.getElementById("brief-page");
  const image = document.getElementById("brief-still");
  for (const tab of document.querySelectorAll("[data-brief-chapter]")) {
    const active = Number(tab.dataset.briefChapter) === chapter;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active) page.setAttribute("aria-labelledby", tab.id);
  }
  image.src = "assets/briefing/chapter-" + chapter + ".webp";
  copy(image, ...selected.imageDescription, "alt");
  copy(document.getElementById("brief-title"), ...selected.title);
  copy(document.getElementById("brief-objective"), ...selected.objective);
  displayedChapter = chapter;
}

function bindControls(panel) {
  const tabs = [...panel.querySelectorAll("[data-brief-chapter]")];
  function browse(tab) {
    manualChapter = Number(tab.dataset.briefChapter);
    displayChapter(manualChapter);
  }
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => browse(tab));
    tab.addEventListener("keydown", event => {
      const positions = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 };
      const next = tabs[positions[event.key]];
      if (!next) return;
      event.preventDefault();
      browse(next);
      next.focus();
    });
  }
}

export function updateCampaignBrief(info, paused = false, stage = null) {
  const panel = document.getElementById("campaign-brief");
  if (!panel) return;
  if (displayedChapter === null) bindControls(panel);
  const live = [1, 2, 3].includes(info?.liveChapter) ? info.liveChapter : null;
  const saved = [2, 3].includes(info?.savedChapter) ? info.savedChapter : null;
  panel.hidden = false;
  const defaultChapter = info ? live ?? saved ?? 1 : displayedChapter ?? 1;
  displayChapter(manualChapter ?? defaultChapter);
  const task = document.getElementById("brief-current-task");
  const objective = live && Object.hasOwn(chapterObjectives, stage) ? chapterObjectives[stage] : null;
  task.hidden = !objective;
  copy(task, objective ? "小队当前任务 · " + objective : "", objective ? "Squad objective · " + englishHud(objective) : "");
  const zh = [], en = [];
  if (live) {
    zh.push(ordinals[live - 1] + (paused ? "已暂停，等待队员重连" : "进行中"));
    en.push(paused ? "Chapter " + live + " paused · Waiting for a player to reconnect" : "In progress · Chapter " + live);
  }
  if (saved) { zh.push("房主存档 · " + ordinals[saved - 1]); en.push("Host save · Chapter " + saved); }
  const status = document.getElementById("brief-room-status");
  if (zh.length) copy(status, zh.join("　/　"), en.join("  /  "));
  else if (info) copy(status, "新战役从第一章开始。", "A new campaign starts in Chapter 1.");
  else copy(status, "房间进度暂不可用。", "Room progress is unavailable.");
}
