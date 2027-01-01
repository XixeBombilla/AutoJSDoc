export async function load(id: number): Promise<string[]> {
  return [String(id)];
}
