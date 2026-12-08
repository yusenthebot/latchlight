const sounds = {
  "yard-answer": { answer: "一声沙哑的回应" },
  "yard-line-confirm": {clear:"线路话机响起回铃"},
  "yard-chain": { rattle: "棚下的铁链被撞响" },
  "mate-fall": { startle: "一声短促的喉音" },
  listener: { orient: "衣袖猛地一蹭", search: "停步后，一声粗重的吸气" },
  caller: { inhale: "面罩里传来一声长吸气", cry: "沙哑的长嚎", break: "长吸气戛然而止" },
  response: { answer: "远处传来一声低哑的回应", strike: "铁链绷紧，响板撞响" },
  sleeper: { breath: "低沉的喘息", stir: "金属轻响，喘息变急", wake: "一声突然的嘶吼" },
  radio: { meet: "搭档的定位音", rescue: "急促的救援信标" },
  resident: { breath: "压低的喘息", call: "一声嘶吼", hurt: "痛苦的嘶叫", startle: "短促的惊叫" },
};

const spatialWords = {
  zh: { left: "左侧", right: "右侧", above: "楼上", below: "楼下",
    "door-closed": "门后", "door-ajar": "门缝", wall: "隔墙" },
  en: { left: "Left", right: "Right", above: "Upstairs", below: "Downstairs",
    "door-closed": "Behind the closed door", "door-ajar": "Through the door gap", wall: "Through the wall" },
};

function placeWords(mix, language, text) {
  const words = spatialWords[language];
  const barrier = words[mix.vertical] || words[mix.occludedBy];
  const side = mix.pan < -.3 ? words.left : mix.pan > .3 ? words.right : "";
  return [barrier, side, text].filter(Boolean).join(" · ");
}

export function soundCaption(event, mix) {
  const text = sounds[event.kind]?.[event.kind === "radio" ? event.type : event.cue];
  if (!text || !(mix.volume > 0)) return "";
  return placeWords(mix, "zh", text);
}

const contactWords = {
  footstep: ["脚步声", "Footsteps"],
  "puddle-step": ["踩水声", "Footsteps splash"],
  "metal-step": ["金属踏板响起", "Footsteps on metal"],
  "debris-crunch": ["脚下碎片碎响", "Debris crunches underfoot"],
  "door-latch": ["门闩轻响", "Door latch clicks"],
  "door-creak": ["门轴吱嘎", "Door hinge creaks"],
  "pipe-creak": ["管道吱嘎", "Pipes creak"],
  "door-rattle": ["铁门轻晃", "A steel door rattles"],
  "door-shudder": ["铁门震响", "The steel door shudders"],
  "door-slam": ["门砰地关上", "Door slams"],
  "cart-scrape": ["推车刮过地面", "Cart scrapes across the floor"],
  "cart-squeak": ["推车轮吱响", "Cart wheel squeaks"],
  "cart-roll": ["推车轮滚过地面", "Cart wheels roll"],
  "clutter-bounce": ["东西撞落在地", "An object clatters"],
  "lamp-sway": ["灯架晃响", "Light fixture rattles"],
  "ceiling-thud": ["一声闷撞", "A muffled impact"],
  "ceiling-drag": ["金属拖拽声", "Metal drags across the floor"],
  "glass-break": ["玻璃碎裂", "Glass shatters"],
  "grit-crunch": ["砂砾碎响", "Grit crunches"],
  "ballast-arc": ["灯管噼啪响", "Light fixture crackles"],
  "infected-vocal": ["一声嘶吼", "A rasping cry"],
  "infected-breath": ["压低的喘息", "Ragged breathing"],
  "infected-stumble": ["沉重的跌撞", "A heavy stumble"],
};

export function interactionCaption(event, mix, language = "zh") {
  const words = contactWords[event.type];
  if (!words || !(mix.volume > .032) || !mix.duration || (event.local && event.type === "footstep")) return "";
  const english = language === "en";
  return placeWords(mix, english ? "en" : "zh", words[Number(english)]);
}

export function bindSoundCaptions(option, creature, locator, display = (text) => text) {
  const toggle = option.querySelector("input");
  const preference = "latchlight-coop-sound-captions";
  let locatorTimer, lastEvent = 0, voice = null;
  try { toggle.checked = localStorage.getItem(preference) === "1"; }
  catch { /* The checkbox still works for this page when storage is unavailable. */ }
  option.hidden = false;

  function clear() {
    clearTimeout(locatorTimer);
    creature.textContent = locator.textContent = "";
    lastEvent = 0;
    voice = null;
  }
  toggle.addEventListener("change", () => {
    clear();
    try { localStorage.setItem(preference, toggle.checked ? "1" : "0"); }
    catch { /* Keep the current choice in the checkbox. */ }
  });
  function tick(now = performance.now()) {
    if (!voice || now < voice.next) return;
    let text = "";
    if (now < voice.end) {
      text = soundCaption(voice.event, voice.listen());
      voice.next = now + 50;
    } else if (creature.textContent && now < voice.end + 700) {
      // Allow a short reading tail without keeping an obsolete direction on screen.
      text = sounds[voice.event.kind][voice.event.cue];
      voice.next = voice.end + 700;
    } else {
      voice = null;
    }
    const line = display(text);
    if (creature.textContent !== line) creature.textContent = line;
  }
  return {
    tick,
    follow(event, listen, seconds, delay = 0, now = performance.now()) {
      if (!toggle.checked || !Number.isSafeInteger(event.eid) || event.eid <= lastEvent) return;
      lastEvent = event.eid;
      creature.textContent = "";
      const start = now + delay * 1000;
      voice = { event, listen, next: start, end: start + seconds * 1000 };
      tick(now);
    },
    end(eid, now = performance.now()) {
      if (voice?.event.eid !== eid) return;
      voice.end = Math.min(voice.end, now);
      voice.next = now;
      tick(now);
    },
    get enabled() { return toggle.checked; },
    clear,
    showLocator(event, mix) {
      if (!toggle.checked || !Number.isSafeInteger(event.eid) || event.eid <= lastEvent) return;
      lastEvent = event.eid;
      const text = display(soundCaption(event, mix));
      if (!text) return;
      clearTimeout(locatorTimer);
      if (locator.textContent !== text) locator.textContent = text;
      locatorTimer = setTimeout(() => { locator.textContent = ""; }, 2000);
    },
  };
}
