// QueryPilot: turn a stored document path into a name people can read.
// Stored files look like "custom-documents/HR-Policy.docx-65027963-e4a1-....json";
// this returns "HR-Policy.docx". A path ending in "/" is a whole folder.
const STORED_SUFFIX =
  /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/i;

export function docDisplayName(docpath = "") {
  if (!docpath) return "";
  if (docpath.endsWith("/")) {
    return `${docpath.slice(0, -1).split("/").pop()} (all files)`;
  }
  const file = docpath.split("/").pop();
  return file.replace(STORED_SUFFIX, "").replace(/\.json$/i, "");
}

// Prefer the document's own title when we have its metadata.
export function docTitle(doc = {}) {
  try {
    const meta =
      typeof doc.metadata === "string"
        ? JSON.parse(doc.metadata)
        : doc.metadata;
    if (meta?.title) return meta.title;
  } catch {}
  return docDisplayName(doc.docpath || doc.filename || "");
}
