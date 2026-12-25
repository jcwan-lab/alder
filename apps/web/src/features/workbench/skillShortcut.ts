export function matchesResearch(text: string): boolean {
  const query = text.toLowerCase();
  return (
    query.startsWith("/") &&
    ["/research", "/deep research", "/深度研究", "/研究"].some((alias) => alias.startsWith(query))
  );
}
