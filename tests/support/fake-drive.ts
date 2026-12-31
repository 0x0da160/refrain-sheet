// SPDX-License-Identifier: MIT
/** jsdom's Blob is read with its FileReader alone. */
const textOf = (blob: FormDataEntryValue | null): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob as Blob);
  });

/** Google Drive, as far as the app asks anything of it. Other content makes another version of a file. */
export class FakeDrive {
  readonly files = new Map<string, { name: string; text: string; version: number }>();
  /** What was asked of it: `look`, `read`, `write` or `make`, and the file. */
  readonly asked: string[] = [];
  /** Whether it says which version of a file is the current one. */
  givesVersions = true;
  /** The status it answers the next look at a file with, instead of what it knows. */
  refusal: number | null = null;
  /** What happens as soon as it has answered. */
  afterwards: (() => void) | null = null;

  /** Somebody else puts `text` in the file. */
  change(id: string, text: string): void {
    const file = this.files.get(id)!;
    Object.assign(file, { text, version: file.version + 1 });
  }

  readonly fetch = async (url: string, { method = 'GET', body }: RequestInit): Promise<Response> => {
    const { pathname, searchParams } = new URL(url);
    const id = /\/files\/(.+)$/.exec(pathname)?.[1] ?? `new-${this.files.size}`;
    const what = { GET: searchParams.has('alt') ? 'read' : 'look', PATCH: 'write', POST: 'make' }[method]!;
    this.asked.push(`${what} ${id}`);
    if (what === 'look' && this.refusal) {
      return Response.json({ error: { message: 'Not now' } }, { status: this.refusal });
    }
    if (body instanceof FormData) {
      const { name } = JSON.parse(await textOf(body.get('metadata'))) as { name?: string };
      const before = this.files.get(id) ?? { name: 'Untitled', version: 0 };
      const text = await textOf(body.get('file'));
      this.files.set(id, { name: name ?? before.name, text, version: before.version + 1 });
    }
    const { name, text, version } = this.files.get(id)!;
    const asked = searchParams.get('fields')?.split(',') ?? [];
    const known = { id, name, ...(this.givesVersions && { headRevisionId: `${id}-v${version}` }) };
    const answer =
      what === 'read'
        ? new Response(text)
        : Response.json(Object.fromEntries(Object.entries(known).filter(([field]) => asked.includes(field))));
    this.afterwards?.();
    return answer;
  };
}
