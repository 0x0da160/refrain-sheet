// SPDX-License-Identifier: MIT
/**
 * Clears what the removed AI assistant left in the browser. The hosted app
 * had the assistant up to v0.10.10 (knowledge/decisions/ai-assistant-frozen.md).
 * A person who downloaded its model still keeps 150 to 500 MB in this site's
 * storage, and the Delete AI Model button went away with the assistant, so
 * the hosted app removes the model each time it starts:
 *
 * - WebLLM's Cache Storage caches, which held the default model.
 * - wllama's folder in the Origin Private File System, which held the model
 *   for browsers without WebGPU.
 *
 * Nothing else of the app is kept in either place: the service worker's
 * caches are named under `refrain-sheet-app-` (scripts/lib/pwa.mjs), and the
 * app uses the Origin Private File System for nothing else. Neither step
 * contacts anything. A failure is ignored and the next start tries again.
 */

/** The Cache Storage names WebLLM used, fixed by WebLLM itself. */
const WEBLLM_CACHES = ['webllm/config', 'webllm/wasm', 'webllm/model'] as const;
/** The Origin Private File System folder wllama downloaded into, fixed by wllama itself. */
const WLLAMA_FOLDER = 'cache';

/** The browser storage this module touches; tests pass fakes. */
export interface AiModelStorage {
  readonly caches?: Pick<CacheStorage, 'delete'>;
  readonly storage?: Pick<StorageManager, 'getDirectory'>;
}

function browserStorage(): AiModelStorage {
  return {
    caches: typeof caches === 'undefined' ? undefined : caches,
    storage: typeof navigator === 'undefined' ? undefined : navigator.storage,
  };
}

/** Delete the old AI models from this browser, if any are there. Never rejects. */
export async function removeAiModelLeftovers(target: AiModelStorage = browserStorage()): Promise<void> {
  const { caches: cacheStorage, storage } = target;
  if (cacheStorage) {
    await Promise.all(WEBLLM_CACHES.map((name) => cacheStorage.delete(name).catch(() => false)));
  }
  if (typeof storage?.getDirectory === 'function') {
    try {
      const root = await storage.getDirectory();
      await root.removeEntry(WLLAMA_FOLDER, { recursive: true });
    } catch {
      // No such folder (most people never downloaded the model), a browser
      // that refuses the Origin Private File System, or a file still open in
      // another tab: nothing to clear now.
    }
  }
}
