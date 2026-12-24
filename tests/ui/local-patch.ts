// These component fixtures have one writer. Multi-writer conflict resolution
// and on-disk validation run against the real service in tests/repair.
export function applyLocalPatch<T extends Record<string, unknown>>(current: T, request: RequestInit) {
  const { patch, base, delta } = JSON.parse(String(request.body));
  const result = { ...current, ...patch, revision: Number(current.revision || 0) + 1 };
  if (delta) {
    for (const name of ["states", "articleArchive", "translations", "scholarProfiles"]) {
      if (!patch[name]) continue;
      const map = { ...(current[name] as Record<string, unknown>) };
      for (const id of Object.keys(base[name])) {
        if (!Object.hasOwn(patch[name], id)) delete map[id];
      }
      result[name] = { ...map, ...patch[name] };
    }
  }
  return result as T;
}
