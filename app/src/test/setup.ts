// v1.2 ｜ 2026-12-06 ｜ jsdom 环境保留原生 DOM，仅 node 环境使用最小桩

class MemoryStorage {
  private data = new Map<string, string>();

  get length() {
    return this.data.size;
  }

  clear() {
    this.data.clear();
  }

  getItem(key: string) {
    return this.data.get(key) ?? null;
  }

  key(index: number) {
    return Array.from(this.data.keys())[index] ?? null;
  }

  removeItem(key: string) {
    this.data.delete(key);
  }

  setItem(key: string, value: string) {
    this.data.set(key, String(value));
  }
}

export const audioInstances: FakeAudio[] = [];

export class FakeAudio extends EventTarget {
  private attributes = new Map<string, string>();
  private source = "";

  preload = "";
  paused = true;
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = Number.NaN;

  constructor() {
    super();
    audioInstances.push(this);
  }

  get src() {
    return this.source;
  }

  set src(value: string) {
    this.source = value;
    this.attributes.set("src", value);
  }

  play() {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }

  load() {}

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
    if (name === "src") this.source = "";
  }
}

const hasDom =
  typeof document !== "undefined" &&
  typeof (document as Document).createElement === "function";

if (!hasDom) {
  const storage = new MemoryStorage();

  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: storage,
      location: { href: "http://localhost/" },
      addEventListener: () => {},
      removeEventListener: () => {},
      // 调用时才取 globalThis 上的实现，这样 vi.useFakeTimers() 也能接管 window.setTimeout。
      setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
      clearTimeout: (...args: Parameters<typeof clearTimeout>) =>
        globalThis.clearTimeout(...args),
    },
  });

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      addEventListener: () => {},
      removeEventListener: () => {},
      visibilityState: "visible",
    },
  });
}

try {
  Object.defineProperty(globalThis, "Audio", {
    configurable: true,
    value: FakeAudio,
  });
} catch {
  (globalThis as { Audio?: unknown }).Audio = FakeAudio;
}
