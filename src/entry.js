import { bindLanguage } from "./locale.js";
import { showStartupFailure } from "./startup.js";
import { bindQuality } from "./quality.js";
import { bindCameraPreferences } from "./camera-preferences.js";

bindLanguage();
bindCameraPreferences();
bindQuality(document.querySelector("#quality"));
await import("./game.js").catch(error => showStartupFailure("files", error));
