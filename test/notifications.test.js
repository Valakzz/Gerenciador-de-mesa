import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const notificationScript = await readFile(new URL("../public/js/notifications.js", import.meta.url), "utf8");

function createNotificationEnvironment({ audioSupported = true } = {}) {
  let toneCount = 0;
  let clickHandler;
  const button = {
    textContent: "",
    addEventListener: (_, handler) => { clickHandler = handler; },
    setAttribute(name, value) { this[name] = value; }
  };
  const indicator = { textContent: "" };
  const document = {
    getElementById(id) {
      return id === "soundToggle" ? button : indicator;
    }
  };
  class MockAudioContext {
    state = "suspended";
    currentTime = 0;
    destination = {};

    async resume() {
      this.state = "running";
    }

    createOscillator() {
      return {
        frequency: { setValueAtTime() {} },
        connect() {},
        start() { toneCount += 1; },
        stop() {}
      };
    }

    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}
      };
    }
  }
  const window = {
    setTimeout: (callback) => {
      queueMicrotask(callback);
      return 1;
    },
    ...(audioSupported ? { AudioContext: MockAudioContext } : {})
  };
  vm.runInNewContext(notificationScript, {
    window,
    document,
    console: { warn() {} },
    Set,
    String,
    Promise,
    Error
  });
  return { button, indicator, window, getToneCount: () => toneCount, click: () => clickHandler() };
}

test("sound notifications require user activation and deduplicate queued event IDs", async () => {
  const environment = createNotificationEnvironment();

  environment.window.restaurantSounds.enqueue({ id: "old-event" });
  assert.equal(environment.getToneCount(), 0);

  await environment.click();
  environment.window.restaurantSounds.enqueue({ id: "event-1" });
  environment.window.restaurantSounds.enqueue({ id: "event-1" });
  environment.window.restaurantSounds.enqueue({ id: "event-2" });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(environment.getToneCount(), 3);
  assert.equal(environment.indicator.textContent, "Som ativado");
  await environment.click();
  environment.window.restaurantSounds.enqueue({ id: "event-3" });
  assert.equal(environment.getToneCount(), 3);
  assert.equal(environment.indicator.textContent, "Som desativado");
});

test("sound activation failure leaves visual notifications available", async () => {
  const environment = createNotificationEnvironment({ audioSupported: false });

  await environment.click();
  environment.window.restaurantSounds.enqueue({ id: "event-1" });

  assert.equal(environment.getToneCount(), 0);
  assert.equal(environment.indicator.textContent, "Som indisponível; avisos visuais ativos");
  assert.equal(environment.button["aria-pressed"], "false");
});
