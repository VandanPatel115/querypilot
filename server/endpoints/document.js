const { Document } = require("../models/documents");
const {
  normalizePath,
  normalizeFolderName,
  isFolderFilePath,
  documentsPath,
  isWithin,
  fileData,
} = require("../utils/files");
const { reqBody, userFromSession, multiUserMode } = require("../utils/http");
const { Workspace } = require("../models/workspace");
const {
  flexPermissionValid,
  flexUserRoleValid,
  PERMISSIONS,
  ROLES,
} = require("../utils/middleware/multiUserProtected");
const { validatedRequest } = require("../utils/middleware/validatedRequest");
const fs = require("fs");
const path = require("path");

function documentEndpoints(app) {
  if (!app) return;
  app.post(
    "/document/create-folder",
    [validatedRequest, flexPermissionValid(PERMISSIONS.documentsManage)],
    async (request, response) => {
      try {
        const { name } = reqBody(request);
        let folder;
        try {
          folder = normalizeFolderName(name);
        } catch (e) {
          response.status(400).json({ success: false, message: e.message });
          return;
        }

        const storagePath = path.join(documentsPath, folder);
        if (!isWithin(path.resolve(documentsPath), path.resolve(storagePath)))
          throw new Error("Invalid folder name.");

        if (fs.existsSync(storagePath)) {
          response.status(500).json({
            success: false,
            message: "Folder by that name already exists",
          });
          return;
        }

        fs.mkdirSync(storagePath, { recursive: true });
        response.status(200).json({ success: true, message: null });
      } catch (e) {
        console.error(e);
        response.status(500).json({
          success: false,
          message: `Failed to create folder: ${e.message} `,
        });
      }
    }
  );

  app.post(
    "/document/move-files",
    [validatedRequest, flexPermissionValid(PERMISSIONS.documentsManage)],
    async (request, response) => {
      try {
        const { files } = reqBody(request);
        const invalidMove = files.find(({ to }) => !isFolderFilePath(to));
        if (invalidMove) {
          response.status(400).json({
            success: false,
            message: `Invalid destination "${invalidMove.to}". Files can only be moved into a top-level folder (folder/file.json).`,
          });
          return;
        }

        const docpaths = files.map(({ from }) => from);
        const documents = await Document.where({ docpath: { in: docpaths } });

        const embeddedFiles = documents.map((doc) => doc.docpath);
        const moveableFiles = files.filter(
          ({ from }) => !embeddedFiles.includes(from)
        );

        const movePromises = moveableFiles.map(({ from, to }) => {
          const sourcePath = path.join(documentsPath, normalizePath(from));
          const destinationPath = path.join(documentsPath, normalizePath(to));

          return new Promise((resolve, reject) => {
            if (
              !isWithin(documentsPath, sourcePath) ||
              !isWithin(documentsPath, destinationPath)
            )
              return reject("Invalid file location");

            fs.rename(sourcePath, destinationPath, (err) => {
              if (err) {
                console.error(`Error moving file ${from} to ${to}:`, err);
                reject(err);
              } else {
                resolve();
              }
            });
          });
        });

        Promise.all(movePromises)
          .then(() => {
            const unmovableCount = files.length - moveableFiles.length;
            if (unmovableCount > 0) {
              response.status(200).json({
                success: true,
                message: `${unmovableCount}/${files.length} files not moved. Unembed them from all workspaces.`,
              });
            } else {
              response.status(200).json({
                success: true,
                message: null,
              });
            }
          })
          .catch((err) => {
            console.error("Error moving files:", err);
            response
              .status(500)
              .json({ success: false, message: "Failed to move some files." });
          });
      } catch (e) {
        console.error(e);
        response
          .status(500)
          .json({ success: false, message: "Failed to move files." });
      }
    }
  );

  app.get(
    "/document/:folderName/:filename/raw",
    [validatedRequest, flexPermissionValid(PERMISSIONS.documentsManage)],
    async (request, response) => {
      try {
        const { folderName, filename } = request.params;
        const filePath = `${folderName}/${filename}`;
        
        const fileDataRaw = await fileData(filePath);
        if (!fileDataRaw) {
          response.status(404).json({ success: false, error: "File not found" });
          return;
        }

        response.status(200).json({
          success: true,
          pageContent: fileDataRaw.pageContent,
          preProcessedContent: fileDataRaw.preProcessedContent || "No pre-processed content available.",
          rawXmlContent: fileDataRaw.rawXmlContent || "",
        });
      } catch (e) {
        console.error(e);
        response.status(500).json({ success: false, error: e.message });
      }
    }
  );

  app.get(
    "/document/original",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    async (request, response) => {
      try {
        const {
          sourceUrl = "",
          docTitle = "",
          workspaceSlug = "",
        } = request.query;
        if (!workspaceSlug || (!sourceUrl && !docTitle)) {
          response.status(400).json({
            success: false,
            error: "Missing workspace or document details",
          });
          return;
        }

        // Access check: the user must be able to open this workspace. In
        // single-user mode there is no user, so the workspace only has to exist.
        const user = await userFromSession(request, response);
        const workspace = multiUserMode(response)
          ? await Workspace.getWithUser(user, { slug: String(workspaceSlug) })
          : await Workspace.get({ slug: String(workspaceSlug) });
        if (!workspace) {
          response.status(403).json({
            success: false,
            error: "You do not have access to this workspace.",
          });
          return;
        }

        // The document must belong to that workspace. Match on its url first
        // (unique per upload), then on its title.
        const workspaceDocs = await Document.forWorkspace(workspace.id);
        const parsed = workspaceDocs.map((doc) => {
          let meta = {};
          try {
            meta = JSON.parse(doc.metadata || "{}");
          } catch {}
          return { doc, meta };
        });
        const match =
          (sourceUrl && parsed.find(({ meta }) => meta.url === sourceUrl)) ||
          (docTitle && parsed.find(({ meta }) => meta.title === docTitle));
        if (!match) {
          response.status(404).json({
            success: false,
            error: "This document is no longer in the workspace.",
          });
          return;
        }

        const folderPath = path.resolve(
          documentsPath,
          normalizePath(path.dirname(match.doc.docpath))
        );
        if (!isWithin(documentsPath, folderPath) || !fs.existsSync(folderPath)) {
          response.status(404).json({
            success: false,
            error: "Original file not found. It may have been deleted.",
          });
          return;
        }

        const isDerived = (name) => /\.(json|md|txt)$/i.test(name);
        const candidates = [];
        // 1. The unique upload name the document's url points at.
        if (
          typeof match.meta.url === "string" &&
          match.meta.url.startsWith("file://")
        )
          candidates.push(path.basename(match.meta.url.replace("file://", "")));
        // 2. Older uploads stored under their real name.
        if (match.meta.title) candidates.push(path.basename(match.meta.title));

        let targetFilePath = null;
        for (const name of candidates) {
          const candidate = path.resolve(folderPath, name);
          if (
            !isDerived(name) &&
            isWithin(documentsPath, candidate) &&
            fs.existsSync(candidate)
          ) {
            targetFilePath = candidate;
            break;
          }
        }
        // 3. Spreadsheets keep each sheet as its own document in a folder of
        //    its own; the original is the one non-derived file in that folder.
        if (!targetFilePath && match.doc.docpath.split("/")[0] !== "custom-documents") {
          const original = fs
            .readdirSync(folderPath)
            .find((name) => !isDerived(name));
          if (original) targetFilePath = path.resolve(folderPath, original);
        }

        if (!targetFilePath) {
          response.status(404).json({
            success: false,
            error: "Original file not found. It may have been deleted.",
          });
          return;
        }

        // Download with the real file name, never the internal one.
        const realName = path.basename(
          String(match.meta.title || path.basename(targetFilePath)).replace(
            / - Sheet:.*$/,
            ""
          )
        );
        response.download(targetFilePath, realName);
      } catch (e) {
        console.error("Error downloading original file:", e);
        response
          .status(500)
          .json({ success: false, error: "Failed to download original file" });
      }
    }
  );
}

module.exports = { documentEndpoints };
