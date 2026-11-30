export function collectProjectAssetIds(...serializedProjects) {
  const assetIds = new Set();
  const visited = new WeakSet();

  function collectFinishIds(value) {
    if (typeof value === "string" && value.trim()) {
      assetIds.add(value.trim());
      return;
    }

    if (Array.isArray(value)) {
      value.forEach(collectFinishIds);
      return;
    }

    if (value && typeof value === "object") {
      Object.values(value).forEach(collectFinishIds);
    }
  }

  function collectPaintSectionFinishIds(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const face of Object.values(value)) {
      if (face && typeof face === "object" && !Array.isArray(face)) {
        collectFinishIds(face.sectionMaterials);
      }
    }
  }

  function visit(value) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    if (typeof value.assetId === "string" && value.assetId.trim()) {
      assetIds.add(value.assetId.trim());
    }

    for (const [key, nestedValue] of Object.entries(value)) {
      if (key === "floorFinishes" || key === "wallFinishes") {
        collectFinishIds(nestedValue);
      } else if (
        key === "floorPaintSeparators" ||
        key === "wallPaintSeparators"
      ) {
        collectPaintSectionFinishIds(nestedValue);
      } else {
        visit(nestedValue);
      }
    }
  }

  serializedProjects.forEach(visit);
  return [...assetIds];
}
