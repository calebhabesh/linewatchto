/**
 * Which release's service worker this browser runs or is installing. Each release registers
 * /sw.js?build=<label>, so registering another label installs that release beside the running one.
 */

type BuildWorker = Pick<ServiceWorker, "scriptURL" | "state" | "addEventListener" | "removeEventListener">;

export type InstalledBuild = "waiting" | "active" | "failed" | "unsupported";

function container(): ServiceWorkerContainer | null {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
}

export function workerBuild(worker: Pick<ServiceWorker, "scriptURL"> | null | undefined) {
  return worker ? new URL(worker.scriptURL).searchParams.get("build") : null;
}

export function registerBuildWorker(build: string) {
  return navigator.serviceWorker.register(`/sw.js?build=${encodeURIComponent(build)}`, {
    scope: "/",
    updateViaCache: "none",
  });
}

/** Another release's worker is newest: registering this page's own could replace a newer one. */
export async function otherBuildIsNewest(build: string) {
  const registration = await container()?.getRegistration();
  const newest = registration?.installing ?? registration?.waiting ?? registration?.active;
  return Boolean(newest && workerBuild(newest) !== build);
}

let ownWorkerRegistered = false;

/** Once per page load, so two open releases never take turns replacing each other's worker. */
export async function registerOwnWorkerOnce(build: string) {
  if (ownWorkerRegistered) return null;
  ownWorkerRegistered = true;
  try {
    return await registerBuildWorker(build);
  } catch (error) {
    ownWorkerRegistered = false;
    throw error;
  }
}

function installed(worker: BuildWorker) {
  return new Promise<InstalledBuild>((resolve) => {
    const settle = () => {
      if (worker.state === "installing") return;
      worker.removeEventListener("statechange", settle);
      resolve(worker.state === "redundant" ? "failed" : worker.state === "installed" ? "waiting" : "active");
    };
    worker.addEventListener("statechange", settle);
    settle();
  });
}

/**
 * Downloads a release while the running one stays in use, and answers once all its files are held.
 * A failed install keeps what it downloaded, so the next call continues from there.
 */
export async function installBuild(build: string): Promise<InstalledBuild> {
  const serviceWorker = container();
  if (!serviceWorker || !await serviceWorker.getRegistration()) return "unsupported";
  const registration = await registerBuildWorker(build);
  const worker = [registration.installing, registration.waiting, registration.active]
    .find((candidate) => workerBuild(candidate) === build);
  return worker ? installed(worker) : "failed";
}

const ACTIVATION_TIMEOUT_MS = 10_000;

/**
 * Puts an installed release in charge of this page. False if it is not within 10 seconds. A reload
 * before the worker finishes activating would wait for it on a blank page.
 */
export async function activateBuild(build: string) {
  const serviceWorker = container();
  if (!serviceWorker) return false;
  const inCharge = () => workerBuild(serviceWorker.controller) === build && serviceWorker.controller?.state === "activated";
  if (inCharge()) return true;
  const registration = await serviceWorker.getRegistration();
  const worker = [registration?.waiting, registration?.active].find((candidate) => workerBuild(candidate) === build);
  if (!worker) return false;
  return new Promise<boolean>((resolve) => {
    const settle = () => {
      window.clearTimeout(timeout);
      serviceWorker.removeEventListener("controllerchange", check);
      worker.removeEventListener("statechange", check);
      resolve(inCharge());
    };
    const check = () => {
      if (inCharge() || worker.state === "redundant") settle();
    };
    const timeout = window.setTimeout(settle, ACTIVATION_TIMEOUT_MS);
    serviceWorker.addEventListener("controllerchange", check);
    worker.addEventListener("statechange", check);
    worker.postMessage({ type: "linewatch-skip-waiting" });
    check();
  });
}
