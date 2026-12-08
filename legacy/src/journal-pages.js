// The host stores seat IDs and map keys. Resolve both for the reader when
// displaying or exporting so that a guest sees the account from their own seat.
import { englishHud } from "./hud-english.js";
import { roomEnglish } from "./room-english.js";

const titles = ["第一章 · 厂区供电", "第二章 · 记录箱移交", "第三章 · 夜班编组场"];
const time = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");

function chapterEvents(entry, seat, en) {
  const lines = [];
  const add = (event, zh, english) => lines.push({
    seconds: event.seconds,
    text: time(event.seconds) + " · " + (en ? englishHud(event.area) : event.area) + " · " + (en ? english : zh),
  });
  for (const event of entry.events ?? []) {
    const me = event.actor === seat;
    const actor = me ? "你" : "搭档", subject = me ? "You" : "Your partner";
    if (event.kind === "rescue" || event.kind === "handoff") {
      const target = event.target === seat ? "你" : "搭档", object = event.target === seat ? "you" : "your partner";
      if (event.kind === "rescue") add(event, actor + "救起了" + target + "。", subject + " helped " + object + " up.");
      else add(event, actor + "运抵记录箱，" + target + "接通了接收台。",
        subject + " delivered the recorder and " + object + " connected the receiver.");
    }
    if (event.kind === "line") add(event, actor + "摇动电源，" + (event.target === seat ? "你" : "搭档") + "接通了北门话机。",
      subject + " cranked the generator and " + (event.target === seat ? "you" : "your partner") + " made the pickup call.");
    if (event.kind === "power") add(event, actor + "启动了备用发电机。", subject + " started the backup generator.");
    if (event.kind === "pickup") add(event, actor + "拿起了记录箱。", subject + " picked up the recorder.");
  }
  const chain = entry.chain, after = [];
  if (entry.chapter === 3) {
    if (chain?.status === "rattled") {
      const me = chain.actor === seat;
      add(chain, (me ? "你" : "搭档") + "碰响了链帘。",
        (me ? "You" : "Your partner") + " rattled the chain curtain.");
      if (chain.reply === "answered" && chain.answer)
        add(chain.answer, "一名感染者应声而动。", "An infected worker responded to the noise.");
      if (chain.reply === "pending") after.push(en ? "The chapter ended before a response could be confirmed." : "行动结束时，还不知道有没有感染者应声。");
      if (chain.reply === "none") after.push(en ? "No infected worker answered the chain." : "链响后没有感染者应声。");
    } else if (chain?.status === "quiet") {
      after.push(en ? "Both of you reached the muster gate without rattling the east shed’s chain curtain." : "两人安全抵达集合门，东棚链帘全程未响。");
    } else if (chain?.status === "untripped") {
      after.push(en ? "The squad went down before either of you rattled the east shed’s chain curtain." : "小队失联前，两人都没有碰响东棚链帘。");
    } else after.push(en ? "The condition of the east shed’s chain curtain was not recorded." : "东棚链帘的状态没有留下记录。");
  }
  if (Array.isArray(entry.events) && entry.crew?.every(p => p.rescues === 0))
    after.push(en ? "No rescues were completed this chapter." : "本章没有队员被救起。");
  return [...lines.sort((a, b) => a.seconds - b.seconds).map(line => line.text), ...after];
}

export function journalPages(campaign, seat, en = false) {
  const report = campaign?.report;
  if (!report) return [];
  const label = value => en ? roomEnglish(value) : value;
  return titles.slice(0, report.chapter).map((title, i) => {
    const chapter = i + 1, current = report.chapter === chapter;
    const entry = campaign.history?.find(e => e.chapter === chapter) ??
      (current ? {...report, outcome: campaign.stage === "lost" ? "lost" : "won"} : null);
    const page = {chapter, title: label(title), outcome: "", elapsed: "", headers: [], rows: [], events: [], note: ""};
    if (!entry || entry.outcome === "unrecorded") {
      page.note = en ? "No record survives for this chapter." : "此章没有保留下来的行动记录。";
      return page;
    }
    page.outcome = entry.outcome === "lost" ? (en ? "Squad lost" : "小队失联")
      : chapter === 1 ? (en ? "Safe room reached" : "抵达安全屋")
      : chapter === 2 ? (en ? "Recorder extracted" : "记录箱已撤出")
      : (en ? "Squad extracted" : "小队安全撤离");
    page.elapsed = label("行动用时 " + time(entry.seconds));
    const crew = [...entry.crew].sort((a, b) => a.id - b.id);
    page.headers = [en ? "Chapter actions" : "本章行动", ...crew.map(p => label((p.id + 1) + " 号 · " + (p.id === seat ? "你" : "搭档")))];
    const row = (key, value) => page.rows.push([label(key), ...crew.map(p => label(String(value(p))))]);
    row("击退感染者", p => p.kills);
    row("救起搭档", p => p.rescues);
    if (chapter === 1) row("收货库补给", p => p.collected ? "已领取" : "未领取");
    if (chapter === 2) {
      row("携箱路程", p => p.meters + " 米");
      if (crew.some(p => p.role)) row("最终分工", p => p.role === "courier" ? "运送记录箱" : p.role === "operator" ? "接通接收台" : "—");
    }
    if (chapter === 3) row("到达集合门", p => p.assembled ? "已到达" : "未到达");
    page.events = chapterEvents(entry, seat, en);
    if (!Array.isArray(entry.events))
      page.note = en ? "Only the chapter totals survive. Individual events were not recorded." : "此章只保留了统计，行动经过没有留下记录。";
    else if (entry.omitted > 0)
      page.note = en ? entry.omitted + (entry.omitted === 1 ? " earlier event was omitted." : " earlier events were omitted.") : "另有 " + entry.omitted + " 条较早的行动未保留。";
    return page;
  });
}
