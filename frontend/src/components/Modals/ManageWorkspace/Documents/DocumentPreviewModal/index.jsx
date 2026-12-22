import React, { useState, useEffect } from "react";
import { X } from "@phosphor-icons/react";
import Modal from "@/components/lib/Modal";
import Document from "@/models/document";
import showToast from "@/utils/toast";

export default function DocumentPreviewModal({
  isOpen,
  closeModal,
  item,
  folderName,
}) {
  const [content, setContent] = useState("");
  const [rawXml, setRawXml] = useState("");
  const [rawXmlOriginal, setRawXmlOriginal] = useState("");
  const [viewMode, setViewMode] = useState("markdown"); // "markdown" | "html" | "xml"
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    async function fetchContent() {
      if (!isOpen || !item) return;
      setLoading(true);
      try {
        const _folderName = item.folderName || folderName || "custom-documents";
        const {
          success,
          pageContent,
          preProcessedContent,
          rawXmlContent,
          error,
        } = await Document.getRawContent(_folderName, item.name);

        if (success) {
          setContent(pageContent || "No content available.");
          // QueryPilot: keep the earlier stages only when they exist and add
          // something; empty or duplicate stages are hidden from the tabs.
          const intermediate =
            preProcessedContent &&
            preProcessedContent.trim() !== (pageContent || "").trim()
              ? preProcessedContent
              : "";
          setRawXml(intermediate);
          setRawXmlOriginal(rawXmlContent || "");
          setViewMode("markdown");
        } else {
          showToast(`Failed to fetch document content: ${error}`, "error", {
            clear: true,
          });
        }
      } catch (err) {
        showToast(
          "An error occurred while fetching document content.",
          "error",
          { clear: true }
        );
      } finally {
        setLoading(false);
      }
    }
    fetchContent();
  }, [isOpen, item, folderName]);

  if (!isOpen) return null;

  // QueryPilot: only show the stages this document actually has.
  const name = (item?.name || item?.title || "").toLowerCase();
  const isDocx = name.includes(".docx");
  const isXlsx = name.includes(".xlsx");
  const views = [
    rawXmlOriginal && {
      mode: "xml",
      label: isDocx
        ? "Native (Word XML)"
        : name.includes(".pdf")
          ? "Native (text by page)"
          : "Native content",
    },
    rawXml && {
      mode: "html",
      label: isXlsx ? "Raw CSV (intermediate)" : "Intermediate",
    },
    {
      mode: "markdown",
      label: isDocx
        ? "Final Markdown (what the AI reads)"
        : isXlsx
          ? "Final Key-Value (what the AI reads)"
          : "Final text (what the AI reads)",
    },
  ].filter(Boolean);

  return (
    <Modal isOpen={isOpen} onClose={closeModal} variant="bare">
      <div className="w-full max-w-4xl bg-theme-bg-secondary rounded-lg shadow-xl flex flex-col h-[80vh]">
        <div className="flex items-center justify-between p-4 border-b border-theme-border">
          <div className="flex flex-col">
            <h2 className="text-lg font-semibold text-theme-text-primary">
              Document Preview: {item?.title || "Unknown"}
            </h2>
            <div className="flex gap-4 mt-2">
              {views.map((view, idx) => (
                <label
                  key={view.mode}
                  className="flex items-center gap-2 cursor-pointer text-theme-text-secondary"
                >
                  <input
                    type="radio"
                    name="viewMode"
                    value={view.mode}
                    checked={viewMode === view.mode}
                    onChange={() => setViewMode(view.mode)}
                    className="cursor-pointer"
                  />
                  {idx + 1}. {view.label}
                </label>
              ))}
            </div>
            {views.length === 1 && (
              <p className="text-xs text-theme-text-secondary mt-1">
                This file type has no earlier stages to show. This is the text
                the AI reads.
              </p>
            )}
          </div>
          <button
            onClick={closeModal}
            className="p-1 hover:bg-theme-bg-primary rounded-full transition-colors text-theme-text-secondary"
          >
            <X size={24} weight="bold" />
          </button>
        </div>

        <div className="flex-1 p-4 overflow-hidden flex flex-col">
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-theme-text-secondary">
              <p>Loading document content...</p>
            </div>
          ) : (
            <div className="flex-1 overflow-auto bg-theme-bg-primary rounded p-4 border border-theme-border">
              <pre className="text-theme-text-primary text-sm whitespace-pre-wrap font-mono">
                {viewMode === "markdown" && content}
                {viewMode === "html" && rawXml}
                {viewMode === "xml" && rawXmlOriginal}
              </pre>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
