import { Fragment, useState, useEffect } from "react";
import { decode as HTMLDecode } from "he";
import truncate from "truncate";
import Modal, { ModalHeader, ModalBody } from "@/components/lib/Modal";
import {
  FileText,
  Info,
  ArrowSquareOut,
  GithubLogo,
  YoutubeLogo,
  LinkSimple,
  GitlabLogo,
  GitBranch,
} from "@phosphor-icons/react";
import GmailLogo from "@/pages/Admin/Agents/GMailSkillPanel/gmail.png";
import GoogleCalendarLogo from "@/pages/Admin/Agents/GoogleCalendarSkillPanel/google-calendar.png";
import OutlookLogo from "@/pages/Admin/Agents/OutlookSkillPanel/outlook.png";
import { toPercentString } from "@/utils/numbers";
import { useTranslation } from "react-i18next";
import { useSourcesSidebar } from "../../ChatSidebar";

const CIRCLE_ICONS = {
  file: FileText,
  link: LinkSimple,
  youtube: YoutubeLogo,
  github: GithubLogo,
  gitlab: GitlabLogo,
  gitea: GitBranch,
  confluence: LinkSimple,
  drupalwiki: FileText,
  obsidian: FileText,
  paperlessNgx: FileText,
};

const CIRCLE_IMAGES = {
  gmailThread: GmailLogo,
  gmailAttachment: GmailLogo,
  googleCalendar: GoogleCalendarLogo,
  outlookThread: OutlookLogo,
  outlookAttachment: OutlookLogo,
};

/**
 * Returns the custom image for a given type, or null if no custom image is available.
 * @param {string} type
 * @returns {string|null}
 */
export function getCustomImage(type) {
  return CIRCLE_IMAGES[type] ?? null;
}

/**
 * Renders a circle with a source type icon inside, or a favicon if URL is provided.
 * @param {"file"|"link"|"youtube"|"github"|"gitlab"|"gitea"|"confluence"|"drupalwiki"|"obsidian"|"paperlessNgx"} props.type
 * @param {number} [props.size] - Circle diameter in px
 * @param {number} [props.iconSize] - Icon size in px
 * @param {string} [props.url] - Optional URL to fetch favicon from
 * @param {string} [props.customImage] - Optional custom image to display
 */
export function SourceTypeCircle({
  type = "file",
  size = 22,
  iconSize = 12,
  url = null,
  customImage = null,
}) {
  const Icon = CIRCLE_ICONS[type] || CIRCLE_ICONS.file;
  const [imgError, setImgError] = useState(false);

  let faviconUrl = null;
  if (type === "link" && url) {
    try {
      const hostname = new URL(url).hostname;
      faviconUrl = `https://www.google.com/s2/favicons?domain=${hostname}&sz=64`;
    } catch {
      faviconUrl = null;
    }
  }

  useEffect(() => {
    setImgError(false);
  }, [url]);

  return (
    <div
      className={`${customImage ? "bg-transparent border-none" : "bg-white light:bg-slate-100 border-zinc-800 light:border-white rounded-full"} flex items-center justify-center overflow-hidden`}
      style={{ width: size, height: size }}
    >
      {faviconUrl && !imgError ? (
        <img
          src={faviconUrl}
          alt="favicon"
          style={{ width: size, height: size }}
          className="object-cover"
          onError={() => setImgError(true)}
        />
      ) : customImage ? (
        <img
          src={customImage}
          alt={type}
          style={{ width: size, height: size }}
          className="object-contain bg-transparent"
        />
      ) : (
        <Icon size={iconSize} weight="bold" className="text-black" />
      )}
    </div>
  );
}

export function combineLikeSources(sources) {
  // QueryPilot: when the server marked which sources the answer used, show
  // only those. Older messages (or answers nothing matched) show everything.
  const anyUsed = sources.some((source) => source.used === true);
  const shown = anyUsed ? sources.filter((source) => source.used) : sources;

  const combined = {};
  shown.forEach((source) => {
    const {
      id,
      title,
      text,
      chunkSource = "",
      score = null,
      url = "",
      highlights = source.highlight ? [source.highlight] : [],
    } = source;
    const chunk = { id, text, chunkSource, score, url, highlights };
    // Group by title AND file, so two different documents that share a name
    // (e.g. two "HR-Policy.docx" uploads) are listed separately.
    const key = `${title}::${url}`;
    if (combined.hasOwnProperty(key)) {
      combined[key].chunks.push(chunk);
      combined[key].references += 1;
    } else {
      combined[key] = {
        title,
        url,
        chunks: [chunk],
        references: 1,
      };
    }
  });
  return Object.values(combined);
}

/**
 * QueryPilot: render chunk text with the answer's matching sentences marked.
 * Each highlight is a sentence copied exactly from the chunk.
 */
export function HighlightedText({ text = "", highlights = [] }) {
  const marks = (highlights || []).filter(
    (h) => h && h.length > 3 && text.includes(h)
  );
  if (marks.length === 0) return text;
  const escaped = marks.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "g"));
  return parts.map((part, idx) =>
    marks.includes(part) ? (
      <mark
        key={idx}
        className="bg-yellow-300/30 light:bg-yellow-200 text-inherit rounded px-0.5"
      >
        {part}
      </mark>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    )
  );
}

export default function Citations({ sources = [] }) {
  const {
    sidebarOpen,
    openSidebar,
    closeSidebar,
    sources: currentSources,
  } = useSourcesSidebar();
  const { t } = useTranslation();
  if (sources.length === 0) return null;

  const combined = combineLikeSources(sources);
  const visibleSources = combined.slice(0, 3);
  const remainingCount = Math.max(0, combined.length - 3);

  function handleOpenSourcesSidebar() {
    if (sidebarOpen && sources === currentSources) {
      closeSidebar();
    } else {
      openSidebar(sources);
    }
  }

  return (
    <button
      onClick={handleOpenSourcesSidebar}
      className="w-fit flex items-center gap-[5px] px-[10px] py-[4px] rounded-full hover:bg-white/5 light:hover:bg-black/5 transition-colors"
      type="button"
    >
      <span className="text-xs text-white light:text-slate-800">
        {t("chat_window.sources")}
      </span>
      <div
        className="relative h-[22px]"
        style={{ width: `${visibleSources.length * 17 + 5}px` }}
      >
        {visibleSources.map((source, idx) => {
          const info = parseChunkSource(source);
          const customImage = CIRCLE_IMAGES[info.icon];
          return (
            <div
              key={`${source.title}-${source.url}-${idx}`}
              className={`absolute top-0 size-[22px] rounded-full ${customImage ? "border-none" : "border-2 border-zinc-800 light:border-white"}`}
              style={{ left: `${idx * 17}px`, zIndex: 3 - idx }}
            >
              <SourceTypeCircle
                type={info.icon}
                size={18}
                iconSize={10}
                url={info.href}
                customImage={customImage}
              />
            </div>
          );
        })}
      </div>
      {remainingCount > 0 && (
        <span className="text-xs text-white light:text-slate-800">
          + {remainingCount}
        </span>
      )}
    </button>
  );
}

export function omitChunkHeader(text) {
  if (!text.includes("<document_metadata>")) return text;
  return text.split("</document_metadata>")[1].trim();
}

export function CitationDetailModal({ source, onClose }) {
  const { references, title, chunks } = source;
  const chunkSource = chunks[0]?.chunkSource || "";
  // Fallback to the source object's URL if chunk URL is missing
  const sourceUrl = chunks[0]?.url || source.url || "";
  const { isUrl, text: webpageUrl, href: linkTo } = parseChunkSource(source);
  const { t } = useTranslation();

  return (
    <Modal isOpen={!!source} onClose={onClose} size="lg">
      <ModalHeader
        title={
          isUrl ? (
            <a
              href={linkTo}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-x-1 max-w-full overflow-hidden hover:underline hover:text-blue-300 light:hover:text-blue-600"
            >
              <span className="truncate" title={webpageUrl}>
                {truncate(webpageUrl, 45)}
              </span>
              <ArrowSquareOut className="flex-shrink-0" />
            </a>
          ) : (
            truncate(title, 45)
          )
        }
        subtitle={
          references > 1 ? `Referenced ${references} times.` : undefined
        }
        onClose={onClose}
      />
      <ModalBody>
        {!isUrl && (
          // QueryPilot: download the original uploaded file for this citation.
          <button
            type="button"
            onClick={async (e) => {
              e.preventDefault();
              await import("@/models/document").then((m) =>
                m.default.downloadOriginal({ sourceUrl, docTitle: title })
              );
            }}
            className="mb-2 text-sm text-blue-400 hover:text-blue-300 light:text-blue-600 light:hover:text-blue-800 text-left w-fit border-none bg-transparent p-0 cursor-pointer"
          >
            Download Original Document
          </button>
        )}
        {chunks.map(({ text, score, highlights }, idx) => (
          <Fragment key={idx}>
            <div className="text-zinc-100 light:text-slate-900">
              <div className="flex flex-col w-full justify-start gap-y-1">
                <p className="text-zinc-100 light:text-slate-900 whitespace-pre-line">
                  <HighlightedText
                    text={HTMLDecode(omitChunkHeader(text))}
                    highlights={highlights}
                  />
                </p>

                {!!score && (
                  <div className="w-full flex items-center text-xs text-zinc-400 light:text-slate-500 gap-x-2 cursor-default">
                    <div
                      data-tooltip-id="similarity-score"
                      data-tooltip-content={`This is the semantic similarity score of this chunk of text compared to your query calculated by the vector database.`}
                      className="flex items-center gap-x-1"
                    >
                      <Info size={14} />
                      <p>
                        {toPercentString(score)}{" "}
                        {t("chat_window.similarity_match")}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
            {idx !== chunks.length - 1 && (
              <hr className="border-zinc-800 light:border-slate-200" />
            )}
          </Fragment>
        ))}
      </ModalBody>
    </Modal>
  );
}

const supportedSources = [
  "link://",
  "confluence://",
  "github://",
  "gitlab://",
  "gitea://",
  "drupalwiki://",
  "youtube://",
  "obsidian://",
  "paperless-ngx://",
  "gmail-thread://",
  "gmail-attachment://",
  "google-calendar://",
  "outlook-thread://",
  "outlook-attachment://",
];

/**
 * Parses the chunk source to get the correct title and/or display text for citations
 * which contain valid outbound links that can be clicked by the
 * user when viewing a citation. Optionally allows various icons
 * to show distinct types of sources.
 * @param {{title: string, chunks: {text: string, chunkSource: string}[]}} options
 * @returns {{isUrl: boolean, text: string, href: string, icon: string}}
 */
export function parseChunkSource({ title = "", chunks = [] }) {
  const nullResponse = {
    isUrl: false,
    text: null,
    href: null,
    icon: "file",
  };

  if (
    !chunks.length ||
    !supportedSources.some((source) =>
      chunks[0].chunkSource?.startsWith(source)
    )
  )
    return nullResponse;

  try {
    const sourceID = supportedSources.find((source) =>
      chunks[0].chunkSource?.startsWith(source)
    );
    let url, text, icon;

    // Try to parse the URL from the chunk source
    // If it fails, we'll use the title as the text and the link icon
    // but the document will not be linkable
    try {
      url = new URL(chunks[0].chunkSource.split(sourceID)[1]);
    } catch {}

    switch (sourceID) {
      case "link://":
        text = url.host + url.pathname;
        icon = "link";
        break;

      case "youtube://":
        text = title;
        icon = "youtube";
        break;

      case "github://":
        text = title;
        icon = "github";
        break;

      case "gitlab://":
        text = title;
        icon = "gitlab";
        break;

      case "gitea://":
        text = title;
        icon = "gitea";
        break;

      case "confluence://":
        text = title;
        icon = "confluence";
        break;

      case "drupalwiki://":
        text = title;
        icon = "drupalwiki";
        break;

      case "obsidian://":
        text = title;
        icon = "obsidian";
        break;

      case "paperless-ngx://":
        text = title;
        icon = "paperlessNgx";
        break;

      case "gmail-thread://":
        text = title;
        icon = "gmailThread";
        break;
      case "gmail-attachment://":
        text = title;
        icon = "gmailAttachment";
        break;

      case "google-calendar://":
        text = title;
        icon = "googleCalendar";
        break;

      case "outlook-thread://":
        text = title;
        icon = "outlookThread";
        break;

      case "outlook-attachment://":
        text = title;
        icon = "outlookAttachment";
        break;

      default:
        text = url.host + url.pathname;
        icon = "link";
        break;
    }

    return {
      isUrl: !!url,
      href: url?.toString() ?? "#",
      text,
      icon,
    };
  } catch (err) {
    console.warn(`Unsupported source identifier ${chunks[0].chunkSource}`, err);
  }
  return nullResponse;
}
