const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
class Element {
  constructor(parentElement = null, field = false) { this.parentElement = parentElement; this.field = field; this.scrollTop = 0; this.handlers = new Map(); this.css = {}; this.style = { setProperty: (key, value) => { this.css[key] = value; } }; }
  matches() { return this.field; }
  toggleAttribute() {}
  addEventListener(name, cb) { this.handlers.set(name, cb); }
  removeEventListener(name) { this.handlers.delete(name); }
  emit(name, x, y, target = this, count = 1) {
    const t = { identifier: 42, clientX: x, clientY: y };
    const event = { target, touches: Array(count).fill(t), changedTouches: [t], cancelable: true, preventDefault() { this.prevented = true; } };
    this.handlers.get(name)?.(event);
    return !!event.prevented;
  }
}
const moduleUnderTest = { exports: {} };
let indicator, cleanup, calls = 0;
const win = { scrollY: 0, matchMedia: () => ({ matches: true }) };
vm.runInNewContext(ts.transpileModule(fs.readFileSync("app/use-pull-refresh.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, {
  exports: moduleUnderTest.exports, window: win, Element, getComputedStyle: () => ({ overflowY: "auto" }),
  clearTimeout, setTimeout: () => 1,
  require: () => ({
    useEffect: fn => { cleanup = fn(); },
    useRef: current => ({ current }),
    useState: () => [null, next => { indicator = typeof next === "function" ? next(indicator) : next; }],
  }),
});
const { usePullRefresh, pullDirection, elasticPullSpace } = moduleUnderTest.exports;
const menu = new Element(), main = new Element();
const config = (open, blocked = false) => {
  cleanup?.(); indicator = null;
  usePullRefresh({ current: menu }, { current: main }, open, blocked, async () => { calls++; return true; });
};
const gesture = (pane, x, y, target = pane) => {
  pane.emit("touchstart", 10, 10, target);
  pane.emit("touchmove", x, y, target);
  pane.emit("touchend", x, y, target);
};
(async () => {
  assert.equal(pullDirection(2, 4), "waiting");
  assert.equal(elasticPullSpace(-20), 0);
  assert(elasticPullSpace(60)>elasticPullSpace(30));
  assert.equal(elasticPullSpace(500), 76);
  assert.equal(pullDirection(40, 35), "cancel");
  assert.equal(pullDirection(0, -50), "cancel");
  config(false);
  gesture(main, 13, 36); gesture(main, 90, 12); gesture(menu, 13, 94);
  assert.equal(calls, 0);
  win.scrollY = 100;
  gesture(main, 13, 94);
  win.scrollY = 0;
  gesture(main, 13, 94, new Element(main, true));
  const nested = new Element(main);
  nested.scrollTop = 100;
  gesture(main, 13, 94, nested);
  assert.equal(calls, 0);
  main.emit("touchstart", 10, 10);
  assert.equal(main.emit("touchmove", 13, 94), true);
  assert.equal(indicator.label, "Rilascia per aggiornare");
  assert.equal(indicator.phase, "ready");
  assert(parseInt(main.css["--todly-pull-space"]) > 0);
  main.emit("touchend", 13, 94);
  assert.equal(calls, 1);
  assert.equal(main.css["--todly-pull-space"], "46px");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(indicator.label, "Aggiornato");
  assert.equal(main.css["--todly-pull-space"], "0px");
  config(true);
  menu.scrollTop = 50;
  gesture(menu, 13, 94);
  menu.scrollTop = 0;
  menu.emit("touchstart", 10, 10);
  menu.emit("touchmove", 13, 94, menu, 2);
  menu.emit("touchend", 13, 94);
  assert.equal(calls, 1);
  gesture(menu, 13, 94);
  assert.equal(indicator.pane, "menu");
  assert.equal(menu.css["--todly-pull-space"], "46px");
  assert.equal(calls, 2);
  config(false, true);
  gesture(main, 13, 94);
  assert.equal(calls, 2);
  cleanup();
  console.log("PASS: pull-to-refresh on content and sidebar; excludes scrolling, short pulls, swipes and forms.");
})().catch(err => { console.error(err); process.exitCode = 1; });
