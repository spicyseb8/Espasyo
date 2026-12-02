import { FieldPath } from "firebase-admin/firestore";

const MAX_PAGE_SIZE = 100;
const SOURCES = [
  {
    key: "structure",
    field: "publishedStructureAssetIds",
    label: "published structure",
  },
  {
    key: "design",
    field: "designAssetIds",
    label: "client design",
  },
];

function invalidCursor() {
  const error = new Error("Project usage cursor is invalid.");
  error.statusCode = 400;
  return error;
}

function decodeCursor(cursor) {
  if (!cursor) return { structure: null, design: null };

  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      value.version !== 1 ||
      SOURCES.some(({ key }) =>
        value[key] !== null &&
        (typeof value[key] !== "string" ||
          value[key].length === 0 ||
          value[key].includes("/"))
      )
    ) {
      throw invalidCursor();
    }
    return {
      structure: value.structure,
      design: value.design,
    };
  } catch {
    throw invalidCursor();
  }
}

function encodeCursor(cursor) {
  return Buffer.from(JSON.stringify({
    version: 1,
    structure: cursor.structure,
    design: cursor.design,
  })).toString("base64url");
}

function projectFromDocument(document) {
  const data = document.data() ?? {};
  return {
    projectId: document.id,
    projectName:
      typeof data.projectName === "string" && data.projectName.trim()
        ? data.projectName.trim()
        : "Unnamed Project",
    ownerId: typeof data.ownerId === "string" ? data.ownerId : "",
    projectStatus:
      typeof data.projectStatus === "string" ? data.projectStatus : null,
    usedIn: [],
    sources: new Set(),
  };
}

export async function listProjectsUsingAsset({
  db,
  assetId,
  limit = 50,
  cursor,
}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new Error("Project usage limit must be between 1 and 100.");
  }

  const cursors = decodeCursor(cursor);
  const pages = await Promise.all(SOURCES.map(async source => {
    let query = db.collection("projects")
      .where(source.field, "array-contains", assetId)
      .orderBy(FieldPath.documentId())
      .limit(limit + 1);
    if (cursors[source.key]) {
      query = query.startAfter(cursors[source.key]);
    }
    return { source, snapshot: await query.get() };
  }));

  const projectsById = new Map();
  for (const { source, snapshot } of pages) {
    for (const document of snapshot.docs) {
      let project = projectsById.get(document.id);
      if (!project) {
        project = projectFromDocument(document);
        projectsById.set(document.id, project);
      }
      project.sources.add(source.key);
      if (!project.usedIn.includes(source.label)) {
        project.usedIn.push(source.label);
      }
    }
  }

  const projects = [...projectsById.values()]
    .sort((first, second) =>
      first.projectId < second.projectId ? -1 :
        first.projectId > second.projectId ? 1 : 0
    );
  const hasMore = projects.length > limit;
  const pageProjects = projects.slice(0, limit);
  const nextCursors = { ...cursors };

  if (hasMore) {
    for (const { source, snapshot } of pages) {
      const selectedIds = new Set(
        pageProjects
          .filter(project => project.sources.has(source.key))
          .map(project => project.projectId),
      );
      for (const document of snapshot.docs) {
        if (selectedIds.has(document.id)) {
          nextCursors[source.key] = document.id;
        }
      }
    }
  }

  return {
    projects: pageProjects.map(({ sources, ...project }) => project),
    nextCursor: hasMore ? encodeCursor(nextCursors) : null,
  };
}
