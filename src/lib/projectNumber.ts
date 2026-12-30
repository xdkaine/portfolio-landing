export const PROJECT_NUMBER_REGEX = /^[A-Za-z0-9_-]{1,32}$/;

export function nextProjectNumber(projects: readonly { number: string }[]): string | null {
  let highest = BigInt(0);
  for (const { number } of projects) {
    if (!/^\d+$/.test(number)) continue;
    const value = BigInt(number);
    if (value > highest) highest = value;
  }
  const next = String(highest + BigInt(1));
  return PROJECT_NUMBER_REGEX.test(next) ? next : null;
}
