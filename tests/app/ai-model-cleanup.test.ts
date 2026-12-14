// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from 'vitest';
import { removeAiModelLeftovers } from '../../src/app/ai-model-cleanup';

/** A fake Origin Private File System root holding the given top-level folders. */
function fakeRoot(folders: string[], fail?: Error) {
  const held = new Set(folders);
  const removeEntry = vi.fn(async (name: string, options?: { recursive?: boolean }) => {
    if (fail) throw fail;
    if (!held.has(name)) throw new DOMException('not found', 'NotFoundError');
    if (!options?.recursive) throw new DOMException('not empty', 'InvalidModificationError');
    held.delete(name);
  });
  return { held, root: { removeEntry } as unknown as FileSystemDirectoryHandle, removeEntry };
}

/** A fake Cache Storage holding the given cache names. */
function fakeCaches(names: string[]) {
  const held = new Set(names);
  const del = vi.fn(async (name: string) => held.delete(name));
  return { held, caches: { delete: del } as unknown as CacheStorage, del };
}

describe('removeAiModelLeftovers', () => {
  it('deletes the old model caches and folder, and nothing of the app', async () => {
    const cache = fakeCaches(['webllm/config', 'webllm/wasm', 'webllm/model', 'refrain-sheet-app-1234']);
    const opfs = fakeRoot(['cache', 'other']);
    await removeAiModelLeftovers({
      caches: cache.caches,
      storage: { getDirectory: async () => opfs.root },
    });
    expect([...cache.held]).toEqual(['refrain-sheet-app-1234']);
    expect([...opfs.held]).toEqual(['other']);
    expect(opfs.removeEntry).toHaveBeenCalledWith('cache', { recursive: true });
  });

  it('does nothing visible when no model was ever downloaded', async () => {
    const cache = fakeCaches(['refrain-sheet-app-1234']);
    const opfs = fakeRoot([]);
    await expect(
      removeAiModelLeftovers({ caches: cache.caches, storage: { getDirectory: async () => opfs.root } }),
    ).resolves.toBeUndefined();
    expect([...cache.held]).toEqual(['refrain-sheet-app-1234']);
  });

  it('never rejects when the browser refuses', async () => {
    const opfs = fakeRoot(['cache'], new DOMException('in use', 'NoModificationAllowedError'));
    await expect(
      removeAiModelLeftovers({
        caches: { delete: () => Promise.reject(new Error('refused')) } as unknown as CacheStorage,
        storage: { getDirectory: async () => opfs.root },
      }),
    ).resolves.toBeUndefined();
    await expect(
      removeAiModelLeftovers({
        storage: { getDirectory: () => Promise.reject(new DOMException('private', 'SecurityError')) },
      }),
    ).resolves.toBeUndefined();
    await expect(removeAiModelLeftovers({})).resolves.toBeUndefined();
  });
});
