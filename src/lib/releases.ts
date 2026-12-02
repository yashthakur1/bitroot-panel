// Releases kept by zero-downtime deploys, as `project releases <name>` prints them
// (id|current or id|kept, newest first). Ids are <UTC stamp>-<commit>.

export const RELEASE_ID = /^\d{8}T\d{6}Z-[0-9a-f]+$/;

export interface Release {
  id: string;
  current: boolean;
  /** ISO time the build was made, from its id. */
  builtAt: string;
  commit: string;
}

export function parseReleases(output: string): Release[] {
  return output
    .split('\n')
    .map((l) => l.trim().split('|'))
    .filter(([id]) => id && RELEASE_ID.test(id))
    .map(([id, state]) => {
      const [stamp, commit] = id.split('-');
      const builtAt = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
      return { id, current: state === 'current', builtAt, commit };
    });
}
