// OpenAI Skydive in the ChatGPT app. Skydive's "Control computer" launcher takes typing only the
// first time it opens after the Skydive helper starts (measured 2026-12-17: later opens show a caret
// but keys go to the front app), so each take quits the helper, brings ChatGPT to the front and
// presses its Skydive button by accessibility, as the lead's first working run did. Skydive's
// panels expose no accessibility tree, so the field is checked by reading the screen (empty
// before typing, showing the end of the prompt before Return), and Skydive's own launcher history
// must hold the prompt after Return.
// Skydive's first-run onboarding must be finished beforehand (its window would cover the region).
// Skydive works in the foreground and moves the real pointer.
//
// Known limit (measured 2026-12-17, Skydive 26.1214): with Skydive in front and the caret in its
// launcher (opened from ChatGPT or from its Dock icon), neither cliclick's typing nor
// System Events keystrokes reach the field; text committed by an input method did once. The driver
// therefore stops with an error instead of typing blind, and a Skydive take needs another way in.
import { homedir } from "node:os";
import { join } from "node:path";
import { StopError, clearPause, pausedAgain } from "./skydive-pause.js";
import { CHATGPT, SKYDIVE, appVersion, closeSkydive, setSkydive } from "./common.js";
import { screenText, showsTyped } from "../lib/ax.js";
import { RECT } from "../lib/clean.js";
import { activate, frontApp, isRunning, quit, setWindowFrame, windowFrame, windows } from "../lib/mac.js";
import { applescript, cliclick, run, sleep, until } from "../lib/sh.js";

const APP = join(homedir(), ".codex", "skydive", "Skydive.app");
// Skydive's recent prompts, newest first (its own defaults).
// The ChatGPT composer's text: typing that lands there instead of in Skydive's launcher would be
// sent to ChatGPT by Return (it was, twice, on 2026-12-17), so it is read before and after typing.
const composer = async () => {
  const found = JSON.parse(await run("agent-desktop", ["find", "--app", "ChatGPT", "--role", "textarea"], { timeout: 30000 }).catch(() => "{}"));
  return found?.data?.matches?.map((m) => m.value ?? "").join("|") ?? "";
};
const history = async () => {
  const out = await run("defaults", ["read", SKYDIVE, "skydive.launcherHistory"]).catch(() => "");
  return [...out.matchAll(/^\s*"?(.*?)"?,?$/gm)].map((m) => m[1]).filter((x) => x && x !== "(" && x !== ")");
};

// The launcher through ChatGPT's Skydive button, with the helper started afresh (its first launcher
// took typing once on 2026-12-17; later ones did not).
async function openFromChatGPT() {
  await closeSkydive().catch(() => null);
  if (await isRunning(SKYDIVE)) await quit(SKYDIVE, 10000);
  await activate(CHATGPT);
  await sleep(800);
  const w = await setSkydive(true);
  await sleep(2000);
  return w;
}

// Voice, Skydive's main input ("You speak. Skydive does."): the launcher in its voice form
// (skydive.launcherInput = voice) listens to the default microphone, which is the BlackHole 2ch
// virtual device for the take; the instruction is spoken into it with a fixed TTS voice, never to
// the speakers. t0 is the end of playback; speech_ms is logged apart.
const VOICE = { device: "BlackHole 2ch", voice: "Zoe (Premium)", rate: "170" };
const useVoice = () => (process.env.SKYDIVE_INPUT || "voice") === "voice";
// How an instruction is spoken when its written form does not survive speech (lead, 2026-12-17:
// the hyphen of "trip-1" was lost, so Skydive's rename-files retry says it). Keyed by instruction.
const SPOKEN = {
  "Rename the five files in osd-compare/photos to trip-1 to trip-5, keeping their extensions.":
    "Rename the five files in osd-compare/photos to trip hyphen 1 to trip hyphen 5, keeping their extensions.",
};
// Allows the macOS prompt for Skydive's microphone (the voice route needs it; it is asked once).
const allowSkydiveMic = () => applescript(`tell application "System Events"
    repeat with p in {"UserNotificationCenter", "CoreServicesUIAgent"}
      if exists process p then
        tell process p
          repeat with w in windows
            set t to ""
            repeat with s in static texts of w
              set t to t & (value of s as text) & " "
            end repeat
            if t contains "Skydive" and (t contains "microphone" or t contains "Microphone") then
              repeat with b in buttons of w
                if name of b is in {"Allow", "OK"} then
                  click b
                  return "allowed"
                end if
              end repeat
            end if
          end repeat
        end tell
      end if
    end repeat
  end tell
  return "none"`).catch(() => "none");

export default {
  id: "skydive",
  name: "Skydive",
  // ChatGPT stays shown (its button is pressed by accessibility) but is moved out of the region.
  keep: [SKYDIVE, CHATGPT],

  async info() {
    const models = await run("defaults", ["read", SKYDIVE, "skydive.startupModels"]).catch(() => "");
    const model = /model = "([^"]+)"/.exec(models)?.[1];
    return { version: `${await appVersion(APP)} (ChatGPT ${await appVersion("/Applications/ChatGPT.app")})`, model: model ? `${model} (Default)` : "OpenAI default" };
  },

  async arm() {
    if (useVoice()) {
      this.inputPref = await run("defaults", ["read", SKYDIVE, "skydive.launcherInput"]).catch(() => null);
      await run("defaults", ["write", SKYDIVE, "skydive.launcherInput", "-string", "voice"]);
      await run("SwitchAudioSource", ["-t", "input", "-s", VOICE.device]);
      const now = await run("SwitchAudioSource", ["-c", "-t", "input"]);
      if (now !== VOICE.device) throw new Error(`default input is ${now}, not ${VOICE.device}`);
    }
    this.chatFrame = await windowFrame(CHATGPT);
    if (this.chatFrame) await setWindowFrame(CHATGPT, { ...this.chatFrame, x: RECT.x + RECT.w + 40, y: 300 });
  },

  async start(instruction, { submit = true } = {}) {
    if (useVoice()) return this.speak(instruction, { submit });
    const w = await openFromChatGPT();
    const setup = (await windows()).find((x) => x.owner === "Skydive" && x.name === "Set Up Skydive");
    // Closing it takes the launcher's keyboard focus away, so the take stops instead: finish
    // Skydive's onboarding once (it ends with skydive.onboardingStep = complete).
    if (setup) throw new Error('Skydive opened its "Set Up Skydive" window: finish its onboarding first');
    const front = await frontApp();
    if (front !== CHATGPT && front !== SKYDIVE) throw new Error(`unexpected front app before typing: ${front}`);
    const field = { x: w.x, y: w.y, w: w.w, h: w.h };
    const composerBefore = await composer();
    const before = await screenText(field);
    if (!/control computer/i.test(before)) throw new Error(`Skydive field is not empty before typing: ${before.slice(0, 80)}`);
    await cliclick(`t:${instruction}`);
    await sleep(300);
    if ((await composer()) !== composerBefore) {
      // The keys went to ChatGPT: take the text out of its composer and stop before any Return.
      for (let i = 0; i < 3 && (await composer()) !== composerBefore; i++) {
        await activate(CHATGPT);
        await cliclick("kd:cmd", "t:a", "ku:cmd", "kp:delete");
        await sleep(400);
      }
      const left = (await composer()) !== composerBefore ? " (text still in the composer: clear it by hand)" : " (cleared)";
      throw new Error(`the prompt went into ChatGPT's composer, not Skydive's launcher${left}; nothing sent`);
    }
    const typed = await screenText(field);
    if (!showsTyped(typed, instruction)) throw new Error(`typed text not seen in the Skydive field: ${typed.slice(0, 120)}`);
    if (!submit) {
      await cliclick("kd:cmd", "t:a", "ku:cmd", "kp:delete");
      return null;
    }
    // Return through System Events, as for Freefall (cliclick's Return was not taken).
    const t0 = Date.now();
    await applescript('tell application "System Events" to key code 36');
    // Taken: the prompt is in Skydive's history, or it has left the launcher field.
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
    const taken = await until(async () => norm((await history())[0] ?? "") === norm(instruction) || !showsTyped(await screenText(field), instruction), { timeout: 4000, every: 500 });
    if (!taken) throw new Error("Skydive did not take the prompt on Return");
    return t0;
  },

  // The voice route: open the launcher (helper started afresh), speak, check nothing went to ChatGPT.
  async speak(instruction, { submit = true } = {}) {
    // The helper is restarted only when the launcher is not in its voice form (150 pt tall, the
    // text form is 116): a restart brings back Skydive's usage-pause badge (measured 2026-12-17).
    await closeSkydive().catch(() => null);
    await activate(CHATGPT);
    await sleep(800);
    let w = await setSkydive(true);
    if (w.h < 140) w = await openFromChatGPT();
    await sleep(2000);
    if ((await windows()).some((x) => x.owner === "Skydive" && x.name === "Set Up Skydive")) {
      throw new Error('Skydive opened its "Set Up Skydive" window: finish its onboarding first');
    }
    const spoken = SPOKEN[instruction] ?? instruction;
    this.extra = { input_route: "voice", tts: `${VOICE.voice} -r ${VOICE.rate}`, spoken_instruction: spoken };
    if (!submit) return null;
    // Skydive's usage pause: Continue at most once per batch, then speak in this same helper session.
    const p = await clearPause();
    Object.assign(this.extra, { usage_pause_percent: p.percent, continued: p.continued });
    await sleep(1000);
    this.extra.mic_prompt = await allowSkydiveMic();
    const composerBefore = await composer();
    const historyBefore = (await history())[0] ?? "";
    const started = Date.now();
    await run("say", ["-v", VOICE.voice, "-r", VOICE.rate, "-a", VOICE.device, spoken], { timeout: 120000 });
    const t0 = Date.now();
    this.extra.speech_ms = t0 - started;
    if ((await composer()) !== composerBefore) throw new Error("ChatGPT's composer changed during the spoken prompt");
    await sleep(3000);
    if (await pausedAgain()) throw new StopError("Skydive paused again right after the spoken prompt");
    // Whether Skydive logged the prompt; the readback decides the take either way.
    this.extra.history_new = Boolean(await until(async () => ((await history())[0] ?? "") !== historyBefore, { timeout: 6000, every: 500 }));
    return t0;
  },

  async status() { return null; },

  // Esc twice stops a Skydive task.
  async stop() {
    await cliclick("kp:esc", "w:150", "kp:esc");
  },

  async disarm() {
    // Inside skydive-batch.js the batch keeps the voice form for all its takes and restores it at the end.
    if (this.inputPref !== undefined && !process.env.SKYDIVE_CONTINUE_FILE) {
      await run("defaults", ["write", SKYDIVE, "skydive.launcherInput", "-string", this.inputPref ?? "text"]).catch(() => null);
    }
    await closeSkydive();
    if (this.chatFrame) await setWindowFrame(CHATGPT, this.chatFrame);
  },
};
