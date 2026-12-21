import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useLayoutEffect,
} from "react";
import {
  Folder,
  File,
  MagnifyingGlass,
  CheckSquareOffset,
  ArrowLeft,
} from "@phosphor-icons/react";
import { getCaretCoordinates } from "../../../../../utils/caret";
import Workspace from "@/models/workspace";
import { docTitle } from "@/utils/docDisplayName";

/**
 * QueryPilot @doc / -@doc menu.
 * - Typing in the top-level search finds documents across ALL folders, as well
 *   as folders, so "@doc" then "HR" finds HR-Policy.docx straight away.
 * - Inside a folder, a "Back to folders" row returns to the folder list.
 * - The document list is reloaded every time the menu opens, so newly
 *   embedded documents show up without refreshing the page.
 */
export default function DocMenu({
  workspace,
  showing,
  setShowing,
  onSelect,
  promptRef,
}) {
  const [position, setPosition] = useState({ left: 0 });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [documents, setDocuments] = useState(workspace?.documents || []);
  const menuRef = useRef(null);

  // Keep in step with the workspace prop.
  useEffect(() => {
    setDocuments(workspace?.documents || []);
  }, [workspace?.documents]);

  // Reload the workspace's documents each time the menu opens.
  useEffect(() => {
    if (!showing || !workspace?.slug) return;
    let cancelled = false;
    Workspace.bySlug(workspace.slug)
      .then((fresh) => {
        if (!cancelled && Array.isArray(fresh?.documents))
          setDocuments(fresh.documents);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showing, workspace?.slug]);

  // Group workspace documents by folder.
  const folders = useMemo(() => {
    const grouped = {};
    documents.forEach((doc) => {
      const parts = doc.docpath.split("/");
      const folderName =
        parts.length > 1 ? parts.slice(0, -1).join("/") : "Root";
      if (!grouped[folderName]) grouped[folderName] = [];
      grouped[folderName].push({ ...doc, title: docTitle(doc), folderName });
    });
    return grouped;
  }, [documents]);

  const query = searchQuery.trim().toLowerCase();
  const allFiles = useMemo(() => Object.values(folders).flat(), [folders]);

  // One flat list of rows, so mouse and keyboard work the same way.
  const items = useMemo(() => {
    if (selectedFolder) {
      const files = (folders[selectedFolder] || []).filter((file) =>
        file.title.toLowerCase().includes(query)
      );
      return [
        { type: "back" },
        { type: "selectAll" },
        ...files.map((file) => ({ type: "file", file })),
      ];
    }
    const folderRows = Object.keys(folders)
      .filter((folder) => folder.toLowerCase().includes(query))
      .map((folder) => ({ type: "folder", folder }));
    if (!query) return folderRows;
    const fileRows = allFiles
      .filter((file) => file.title.toLowerCase().includes(query))
      .map((file) => ({ type: "file", file, showFolder: true }));
    return [...fileRows, ...folderRows];
  }, [selectedFolder, folders, allFiles, query]);

  // Position the menu next to the caret.
  useLayoutEffect(() => {
    if (showing && promptRef.current && menuRef.current) {
      const coords = getCaretCoordinates(
        promptRef.current,
        promptRef.current.selectionEnd
      );
      const textareaRect = promptRef.current.getBoundingClientRect();
      const parentRect = menuRef.current.parentElement.getBoundingClientRect();
      const textareaLeftOffset = textareaRect.left - parentRect.left;
      setPosition({ left: textareaLeftOffset + coords.left });
    } else if (!showing) {
      setSearchQuery("");
      setSelectedFolder(null);
      setHighlightedIndex(0);
    }
  }, [showing]);

  const goBack = () => {
    setSelectedFolder(null);
    setSearchQuery("");
    setHighlightedIndex(0);
  };

  const activate = (item) => {
    if (!item) return;
    if (item.type === "back") return goBack();
    if (item.type === "selectAll") return onSelect(selectedFolder + "/");
    if (item.type === "folder") {
      setSelectedFolder(item.folder);
      setSearchQuery("");
      setHighlightedIndex(0);
      return;
    }
    if (item.type === "file") return onSelect(item.file.docpath);
  };

  useEffect(() => {
    if (!showing) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setShowing(false);
        e.preventDefault();
        return;
      }
      if (items.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev + 1) % items.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev - 1 + items.length) % items.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        activate(items[highlightedIndex]);
      } else if (
        e.key === "Backspace" &&
        searchQuery === "" &&
        selectedFolder
      ) {
        e.preventDefault();
        goBack();
      }
    };
    const currentRef = promptRef.current;
    if (currentRef) {
      currentRef.addEventListener("keydown", handleKeyDown);
      return () => currentRef.removeEventListener("keydown", handleKeyDown);
    }
  }, [showing, selectedFolder, highlightedIndex, searchQuery, items]);

  if (!showing) return null;

  const rowClass = (idx) =>
    `flex items-center gap-2 px-3 py-2 cursor-pointer text-sm ${
      highlightedIndex === idx
        ? "bg-zinc-800 light:bg-slate-200 text-white light:text-slate-800"
        : "text-gray-300 light:text-slate-600 hover:bg-zinc-800/50 light:hover:bg-slate-200/50"
    }`;

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShowing(false)}
      />
      <div
        ref={menuRef}
        className="absolute z-50 bg-zinc-900 light:bg-slate-100 border border-slate-700/50 light:border-slate-300 rounded-lg shadow-xl w-80 max-h-72 overflow-hidden flex flex-col bottom-full mb-2"
        style={{ left: `${position.left}px` }}
      >
        <div className="p-2 border-b border-zinc-700 light:border-slate-300 relative flex items-center">
          <MagnifyingGlass
            className="absolute left-4 text-gray-400 light:text-slate-500"
            size={16}
          />
          <input
            autoFocus
            className="w-full pl-8 pr-2 py-1 bg-transparent text-sm text-gray-200 light:text-slate-800 placeholder:text-zinc-500 light:placeholder:text-slate-400 focus:outline-none"
            placeholder={
              selectedFolder
                ? `Search in ${selectedFolder}...`
                : "Search documents or folders..."
            }
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && searchQuery === "" && selectedFolder)
                goBack();
            }}
          />
        </div>

        <div className="flex-1 overflow-y-auto no-scroll mt-1">
          {items.length === 0 && (
            <div className="px-3 py-3 text-sm text-gray-400 light:text-slate-500">
              {documents.length === 0
                ? "No documents in this workspace yet."
                : "No matching documents or folders."}
            </div>
          )}
          {items.map((item, idx) => {
            if (item.type === "back")
              return (
                <div
                  key="back"
                  className={`${rowClass(idx)} border-b border-zinc-700 light:border-slate-300`}
                  onClick={() => activate(item)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                >
                  <ArrowLeft size={16} />
                  <span>Back to folders</span>
                </div>
              );
            if (item.type === "selectAll")
              return (
                <div
                  key="selectAll"
                  className={`${rowClass(idx)} text-blue-400 light:text-blue-600`}
                  onClick={() => activate(item)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                >
                  <CheckSquareOffset size={16} />
                  <span className="truncate">
                    All files in {selectedFolder}
                  </span>
                </div>
              );
            if (item.type === "folder")
              return (
                <div
                  key={`folder-${item.folder}`}
                  className={rowClass(idx)}
                  onClick={() => activate(item)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                >
                  <Folder size={16} />
                  <span className="truncate">{item.folder}</span>
                  <span className="ml-auto text-xs text-gray-400 shrink-0">
                    {folders[item.folder].length} files
                  </span>
                </div>
              );
            return (
              <div
                key={`file-${item.file.docpath}`}
                className={rowClass(idx)}
                onClick={() => activate(item)}
                onMouseEnter={() => setHighlightedIndex(idx)}
                title={item.file.docpath}
              >
                <File size={16} className="shrink-0" />
                <span className="truncate">{item.file.title}</span>
                {item.showFolder && (
                  <span className="ml-auto text-xs text-gray-400 truncate max-w-[40%]">
                    {item.file.folderName}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
