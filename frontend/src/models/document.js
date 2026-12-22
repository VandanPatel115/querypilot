import { API_BASE } from "@/utils/constants";
import { baseHeaders } from "@/utils/request";

const Document = {
  createFolder: async (name) => {
    return await fetch(`${API_BASE}/document/create-folder`, {
      method: "POST",
      headers: baseHeaders(),
      body: JSON.stringify({ name }),
    })
      .then((res) => res.json())
      .catch((e) => {
        console.error(e);
        return { success: false, error: e.message };
      });
  },
  moveToFolder: async (files, folderName) => {
    const data = {
      files: files.map((file) => ({
        from: file.folderName ? `${file.folderName}/${file.name}` : file.name,
        to: `${folderName}/${file.name}`,
      })),
    };

    return await fetch(`${API_BASE}/document/move-files`, {
      method: "POST",
      headers: baseHeaders(),
      body: JSON.stringify(data),
    })
      .then((res) => res.json())
      .catch((e) => {
        console.error(e);
        return { success: false, error: e.message };
      });
  },
  getRawContent: async (folderName, filename) => {
    return await fetch(`${API_BASE}/document/${folderName}/${filename}/raw`, {
      method: "GET",
      headers: baseHeaders(),
    })
      .then((res) => res.json())
      .catch((e) => {
        console.error(e);
        return { success: false, error: e.message };
      });
  },
  downloadOriginal: async (sourceUrlOrOptions = "") => {
    let sourceUrl = "";
    let docTitle = "";

    if (typeof sourceUrlOrOptions === "object" && sourceUrlOrOptions !== null) {
      sourceUrl = sourceUrlOrOptions.sourceUrl || "";
      docTitle = sourceUrlOrOptions.docTitle || "";
    } else if (typeof sourceUrlOrOptions === "string") {
      sourceUrl = sourceUrlOrOptions;
    }

    // QueryPilot: the server checks the user can open this workspace and that
    // the document belongs to it. Citations live on /workspace/<slug>/... pages.
    const workspaceSlug =
      (typeof sourceUrlOrOptions === "object" &&
        sourceUrlOrOptions?.workspaceSlug) ||
      window.location.pathname.match(/\/workspace\/([^/]+)/)?.[1] ||
      "";

    const params = new URLSearchParams();
    if (sourceUrl) params.append("sourceUrl", sourceUrl);
    if (docTitle) params.append("docTitle", docTitle);
    if (workspaceSlug) params.append("workspaceSlug", workspaceSlug);

    return fetch(`${API_BASE}/document/original?${params.toString()}`, {
      method: "GET",
      headers: baseHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(
            body?.error ||
              "The original file is no longer available. It may have been deleted or re-uploaded."
          );
        }
        // Get the filename from the Content-Disposition header if possible
        const contentDisposition = res.headers.get("Content-Disposition");
        let filename = "downloaded_file";
        if (
          contentDisposition &&
          contentDisposition.indexOf("attachment") !== -1
        ) {
          const filenameRegex = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/;
          const matches = filenameRegex.exec(contentDisposition);
          if (matches != null && matches[1]) {
            filename = matches[1].replace(/['"]/g, "");
          }
        }
        return res.blob().then((blob) => ({ blob, filename }));
      })
      .then(({ blob, filename }) => {
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.setAttribute("download", filename);
        document.body.appendChild(link);
        link.click();
        link.parentNode.removeChild(link);
        return { success: true };
      })
      .catch(async (e) => {
        console.error("Error downloading original file:", e);
        // QueryPilot: tell the user instead of failing silently.
        try {
          const { default: showToast } = await import("@/utils/toast");
          showToast(
            e?.message ||
              "The original file is no longer available. It may have been deleted or re-uploaded.",
            "error",
            { clear: true }
          );
        } catch {}
        return { success: false, error: e.message };
      });
  },
};

export default Document;
