import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const notificationScript = await readFile(new URL("../public/js/core/notifications.js", import.meta.url), "utf8");

function createNotificationEnvironment({ audioSupported = true, autoplayAllowed = true, storedMuted = null } = {}) {
  let oscillatorStarts = 0;
  let clickHandler;
  const documentListeners = {};
  const storage = new Map(storedMuted === null ? [] : [["restaurantSoundMuted", String(storedMuted)]]);
  const button = {
    textContent: "",
    addEventListener: (_, handler) => { clickHandler = handler; },
    setAttribute(name, value) { this[name] = value; }
  };
  const indicator = { textContent: "", classList: { toggle() {} } };
  const document = {
    visibilityState: "visible",
    getElementById(id) {
      return id === "soundToggle" ? button : indicator;
    },
    addEventListener(type, handler) {
      documentListeners[type] = handler;
    }
  };
  let gestureHappened = false;
  class MockAudioContext {
    state = "suspended";
    currentTime = 0;
    destination = {};

    async resume() {
      if (autoplayAllowed || gestureHappened) this.state = "running";
    }

    createOscillator() {
      return {
        type: "sine",
        frequency: { setValueAtTime() {} },
        connect() {},
        start() { oscillatorStarts += 1; },
        stop() {}
      };
    }

    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}
      };
    }

    createDynamicsCompressor() {
      return { connect() {} };
    }
  }
  const window = {
    setTimeout: (callback) => {
      queueMicrotask(callback);
      return 1;
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    },
    ...(audioSupported ? { AudioContext: MockAudioContext } : {})
  };
  vm.runInNewContext(notificationScript, {
    window,
    document,
    console: { warn() {} },
    Set,
    String,
    Boolean,
    Promise,
    Error,
    queueMicrotask
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  return {
    button,
    indicator,
    storage,
    window,
    settle,
    played: () => window.restaurantSounds.played,
    oscillatorStarts: () => oscillatorStarts,
    click: () => clickHandler(),
    gesture: async () => {
      gestureHappened = true;
      documentListeners.pointerdown?.();
      await settle();
    }
  };
}

test("sound is on by default (no activation button) and deduplicates event IDs", async () => {
  const environment = createNotificationEnvironment();
  await environment.settle();
  assert.equal(environment.indicator.textContent, "Som ligado");
  assert.equal(environment.button.textContent, "Silenciar");

  environment.window.restaurantSounds.enqueue({ id: "event-1" });
  environment.window.restaurantSounds.enqueue({ id: "event-1" });
  environment.window.restaurantSounds.enqueue({ id: "event-2" });
  await environment.settle();

  assert.equal(environment.played(), 2);
  assert.ok(environment.oscillatorStarts() >= 6, "cada alerta toca vários bipes");
});

test("when the browser blocks autoplay, alerts wait and play after the first touch anywhere", async () => {
  const environment = createNotificationEnvironment({ autoplayAllowed: false });
  await environment.settle();
  assert.equal(environment.indicator.textContent, "Toque na tela para liberar o som");

  environment.window.restaurantSounds.enqueue({ id: "event-1" });
  await environment.settle();
  assert.equal(environment.played(), 0);

  await environment.gesture();
  assert.equal(environment.indicator.textContent, "Som ligado");
  assert.equal(environment.played(), 1);
});

test("the button silences alerts and the choice is remembered", async () => {
  const environment = createNotificationEnvironment();
  await environment.settle();
  await environment.click();
  environment.window.restaurantSounds.enqueue({ id: "event-1" });
  await environment.settle();
  assert.equal(environment.played(), 0);
  assert.equal(environment.indicator.textContent, "Som silenciado");
  assert.equal(environment.storage.get("restaurantSoundMuted"), "true");

  const reopened = createNotificationEnvironment({ storedMuted: true });
  await reopened.settle();
  assert.equal(reopened.button.textContent, "Ligar som");
  await reopened.click();
  assert.equal(reopened.played(), 1, "ao religar toca um bipe de teste");
});

test("without audio support, visual notifications remain available", async () => {
  const environment = createNotificationEnvironment({ audioSupported: false });
  await environment.settle();
  environment.window.restaurantSounds.enqueue({ id: "event-1" });

  assert.equal(environment.indicator.textContent, "Som indisponível; avisos visuais ativos");
  assert.equal(environment.button["aria-pressed"], "false");
});
