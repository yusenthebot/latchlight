// Only finished chapters preceding the save point belong in an entrance kit.
import { BAYS } from "../src/annex.js";

export const historyEventLimit = 8;
const areas = new Set([
  ...BAYS.map(([name]) => name), "北侧集合门", "编组场货梯", "轨间横道", "西侧高台",
  "东装卸棚", "夜班编组场", "北侧检修廊", "循环水泵房", "撤离货梯", "联络廊",
  "电缆检修间", "值班室", "一层走廊", "楼梯折返平台", "楼梯下段", "二层安全屋", "楼梯上段",
]);
const stages = [["search","hold","extract"], ["recover","deliver","egress","lift"]];
const kinds = [["rescue","power"], ["rescue","pickup","handoff"]];
const count = n => Number.isSafeInteger(n) && n >= 0;
const seat = id => id === 0 || id === 1;

export function priorChapters(history, chapter) {
  return Array.from({length:chapter-1}, (_,i) =>
    history[i] ?? {chapter:i+1, outcome:"unrecorded"});
}

// Each new seat selects an old kit. Remap both ends of every rescue and handoff
// along with the matching stats, once when the new room accepts both choices.
export function claimHistory(history, picks) {
  return history.map(page => {
    if (page.outcome === "unrecorded") return {...page};
    const crew = picks.map((old,id) => ({...page.crew[old], id}));
    const events = page.events.map(e => ({...e, actor:picks.indexOf(e.actor),
      ...(e.target != null && {target:picks.indexOf(e.target)})}));
    return {...page, crew, events};
  });
}

export function readSavedHistory(history, nextChapter) {
  const check = condition => {
    if (!condition) throw Error("无法识别战役行动记录");
  };
  check(Array.isArray(history) && history.length < nextChapter);
  return history.map((page,i) => {
    const chapter = i+1;
    check(page?.chapter === chapter);
    if (page.outcome === "unrecorded") return {chapter,outcome:page.outcome};
    check(page.outcome === "won" && stages[i].includes(page.lastStage) &&
      count(page.seconds) && count(page.omitted) && Array.isArray(page.crew) &&
      page.crew.length === 2 && Array.isArray(page.events) && page.events.length <= historyEventLimit);
    const crew = page.crew.map((p,id) => {
      check(p?.id === id && count(p.kills) && count(p.rescues));
      const member = {id,kills:p.kills,rescues:p.rescues};
      if (chapter === 1) {
        check(typeof p.collected === "boolean");
        member.collected = p.collected;
      } else {
        check(count(p.meters) && ["operator","courier"].includes(p.role));
        member.meters = p.meters; member.role = p.role;
      }
      return member;
    });
    let previous = 0;
    const events = page.events.map(e => {
      check(e && kinds[i].includes(e.kind) && seat(e.actor) && areas.has(e.area) &&
        count(e.seconds) && e.seconds >= previous && e.seconds <= page.seconds);
      previous = e.seconds;
      const event = {kind:e.kind,seconds:e.seconds,actor:e.actor,area:e.area};
      if (e.kind === "rescue" || e.kind === "handoff") {
        check(seat(e.target) && e.target !== e.actor);
        event.target=e.target;
      }
      return event;
    });
    return {chapter,outcome:page.outcome,lastStage:page.lastStage,seconds:page.seconds,crew,events,omitted:page.omitted};
  });
}
