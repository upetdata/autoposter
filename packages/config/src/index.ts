import { getEnv, type CommonEnv, type WebEnv, type WorkerEnv } from "./env";

export {
  commonEnvSchema,
  webEnvSchema,
  workerEnvSchema,
  parseEnv,
  getEnv,
  resetEnvCache,
  loadRootEnv,
  formatEnvError,
  EnvValidationError,
  type CommonEnv,
  type WebEnv,
  type WorkerEnv,
  type EnvKind,
} from "./env";

/**
 * Env web (lazy). Validasi baru berjalan saat properti pertama kali diakses,
 * sehingga import modul tidak langsung gagal di tooling/test yang tidak butuh env.
 */
export const env: WebEnv = new Proxy({} as WebEnv, {
  get(_target, prop) {
    return getEnv("web")[prop as keyof WebEnv];
  },
});

/** Helper eksplisit untuk worker (subset variabel berbeda dari web). */
export function getWorkerEnv(): WorkerEnv {
  return getEnv("worker");
}

export function getCommonEnv(): CommonEnv {
  return getEnv("common");
}
