// Older snapshots can still contain the retired academic fields.
export function currentProfileFields(profile: Record<string, unknown>) {
  const fields = { ...profile };
  delete fields.advisor;
  delete fields.section;
  delete fields.sectionBadge;
  return fields;
}
