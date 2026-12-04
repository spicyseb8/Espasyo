export function isOptionalFurniturePrice(category: string): boolean {
  const normalizedCategory = category
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");

  return (
    normalizedCategory === "decorations" ||
    normalizedCategory === "appliances"
  );
}
