const { v4: uuidv4 } = require("uuid");
const { safeJsonParse } = require("../http");
const { DocumentManager } = require("../DocumentManager");
const { WorkspaceChats } = require("../../models/workspaceChats");
const { WorkspaceParsedFiles } = require("../../models/workspaceParsedFiles");
const { getVectorDbClass, resolveProviderConnector } = require("../helpers");
const { addChatCostToMetrics } = require("../helpers/modelPricing");
const { writeResponseChunk } = require("../helpers/chat/responses");
const { abortConnectorOnClientDisconnect } = require("../helpers/abortSignals");
const { grepAgents } = require("./agents");
const {
  grepCommand,
  VALID_COMMANDS,
  chatPrompt,
  recentChatHistory,
  sourceIdentifier,
} = require("./index");
const {
  resolveReasoningEffort,
  usesModelRouter,
} = require("../helpers/reasoningEffort");

const VALID_CHAT_MODE = ["automatic", "chat", "query"];

async function streamChatWithWorkspace(
  response,
  workspace,
  message,
  chatMode = "automatic",
  user = null,
  thread = null,
  attachments = [],
  sessionReasoningEffort = null,
  includeDocuments = [],
  excludeDocuments = []
) {
  const uuid = uuidv4();
  // Routed workspaces show no reasoning controls, so a stored effort is
  // never applied to whichever model the router picks.
  if (usesModelRouter(workspace)) sessionReasoningEffort = null;
  let updatedMessage = await grepCommand(message, user);

  if (Object.keys(VALID_COMMANDS).includes(updatedMessage)) {
    const data = await VALID_COMMANDS[updatedMessage](
      workspace,
      message,
      uuid,
      user,
      thread,
      response,
      attachments
    );
    writeResponseChunk(response, data);
    return;
  }

  // If is agent enabled chat we will exit this flow early.
  const isAgentChat = await grepAgents({
    uuid,
    response,
    message: updatedMessage,
    user,
    workspace,
    thread,
    attachments,
    reasoningEffort: sessionReasoningEffort,
  });
  if (isAgentChat) return;

  const {
    connector: LLMConnector,
    routingMetadata,
    prefetchedContext,
    error: routerError,
  } = await resolveLLMConnector({
    workspace,
    message: updatedMessage,
    user,
    thread,
    attachments,
  });

  if (routerError) {
    return writeResponseChunk(response, {
      id: uuid,
      type: "abort",
      textResponse: null,
      sources: [],
      close: true,
      error: routerError,
    });
  }

  // Stopping the generation (or closing the tab) should stop the provider
  // generating too, not just stop us reading the response.
  abortConnectorOnClientDisconnect(response, LLMConnector);

  if (routingMetadata?.routedTo?.shouldNotify) {
    writeResponseChunk(response, {
      uuid: `${uuid}:route`,
      type: "modelRouteNotification",
      routedTo: routingMetadata.routedTo,
    });
  }

  const VectorDb = getVectorDbClass();

  const messageLimit = workspace?.openAiHistory ?? 20;
  const hasVectorizedSpace = await VectorDb.hasNamespace(workspace.slug);
  const embeddingsCount = await VectorDb.namespaceCount(workspace.slug);

  // User is trying to query-mode chat a workspace that has no data in it - so
  // we should exit early as no information can be found under these conditions.
  if ((!hasVectorizedSpace || embeddingsCount === 0) && chatMode === "query") {
    const textResponse =
      workspace?.queryRefusalResponse ??
      "There is no relevant information in this workspace to answer your query.";
    writeResponseChunk(response, {
      id: uuid,
      type: "textResponse",
      textResponse,
      sources: [],
      attachments,
      close: true,
      error: null,
    });
    await WorkspaceChats.new({
      workspaceId: workspace.id,
      prompt: message,
      response: {
        text: textResponse,
        sources: [],
        type: chatMode,
        attachments,
        includeDocuments,
        excludeDocuments,
      },
      threadId: thread?.id || null,
      include: false,
      user,
    });
    return;
  }

  // If we are here we know that we are in a workspace that is:
  // 1. Chatting in "chat" mode and may or may _not_ have embeddings
  // 2. Chatting in "query" mode and has at least 1 embedding
  let completeText;
  let metrics = {};
  let contextTexts = [];
  let sources = [];
  let pinnedDocIdentifiers = [];

  // If the router pre-fetched context we can reuse it; otherwise fetch fresh.
  const {
    rawHistory,
    chatHistory,
    summary,
    pinnedDocs: prefetchedPinnedDocs,
    parsedFiles: prefetchedParsedFiles,
  } = prefetchedContext ??
  (await recentChatHistory({ user, workspace, thread, messageLimit }));

  // Backend tag carry-forward has been removed. The frontend is now the source of truth
  // for sticky tags, and will explicitly pass includeDocuments on each turn until cleared by the user.

  // Pinned docs — reuse pre-fetched if available, otherwise fetch with token cap.
  const docManager = new DocumentManager({
    workspace,
    maxTokens: LLMConnector.promptWindowLimit(),
  });

  const pinnedDocs = prefetchedPinnedDocs ?? (await docManager.pinnedDocs());
  
  const includedDocs = await docManager.getDocsByPaths(includeDocuments);
  const includeDocIdentifiers = includedDocs.map((doc) => sourceIdentifier(doc));

  const excludedDocs = await docManager.getDocsByPaths(excludeDocuments);
  const excludeDocIdentifiers = excludedDocs.map((doc) => sourceIdentifier(doc));

  pinnedDocs.forEach((doc) => {
    const { pageContent, ...metadata } = doc;
    pinnedDocIdentifiers.push(sourceIdentifier(doc));
    contextTexts.push(doc.pageContent);
    sources.push({
      text:
        pageContent.slice(0, 1_000) + "...continued on in source document...",
      ...metadata,
    });
  });



  // Parsed files — reuse pre-fetched if available, otherwise fetch fresh.
  const parsedFiles =
    prefetchedParsedFiles ??
    (await WorkspaceParsedFiles.getContextFiles(
      workspace,
      thread || null,
      user || null
    ));
  parsedFiles.forEach((doc) => {
    const { pageContent, ...metadata } = doc;
    contextTexts.push(doc.pageContent);
    sources.push({
      text:
        pageContent.slice(0, 1_000) + "...continued on in source document...",
      ...metadata,
    });
  });

  let vectorSearchResults = {
    contextTexts: [],
    sources: [],
    message: null,
  };

  if (embeddingsCount !== 0) {
    let queriesToRun = [updatedMessage];
    
    if (workspace.queryReformulation) {
      const { reformulateQuery } = require("../helpers/chat/reformulate");
      queriesToRun = await reformulateQuery(updatedMessage, LLMConnector);
    }
    
    const uniqueSources = new Map();
    const allContextTexts = new Set();
    
    for (const query of queriesToRun) {
      const results = await VectorDb.performSimilaritySearch({
        namespace: workspace.slug,
        input: query,
        LLMConnector,
        similarityThreshold: workspace?.similarityThreshold,
        // Fetch extra candidates so diversifySources can spread the final
        // slots across documents instead of letting one document fill them.
        topN: (workspace?.topN || 4) * 2,
        filterIdentifiers: pinnedDocIdentifiers,
        includeIdentifiers: includeDocIdentifiers,
        excludeIdentifiers: excludeDocIdentifiers,
        rerank: workspace?.vectorSearchMode === "rerank",
      });
      
      if (results.message) {
        vectorSearchResults.message = results.message;
        break; // Stop on error
      }
      
      // Key each chunk by document AND text. Keying by document alone kept only
      // one chunk per document, which dropped useful text and forced the
      // history backfill to top up the context on almost every question.
      results.sources.forEach((source) =>
        uniqueSources.set(`${sourceIdentifier(source)}::${source.text}`, source)
      );
      results.contextTexts.forEach((text) => allContextTexts.add(text));
    }

    // QueryPilot: cap how many slots any one document can take.
    if (!vectorSearchResults.message) {
      const { diversifySources } = require("../helpers/chat");
      const limit = (workspace?.topN || 4) * queriesToRun.length;
      const kept = diversifySources(
        Array.from(uniqueSources.values()),
        limit,
        (source) => sourceIdentifier(source)
      );
      uniqueSources.clear();
      allContextTexts.clear();
      kept.forEach((source) => {
        uniqueSources.set(`${sourceIdentifier(source)}::${source.text}`, source);
        allContextTexts.add(source.text);
      });
    }

    // QueryPilot: when several documents are tagged with @doc, make sure each
    // one contributes at least one chunk, so a document that mentions the
    // topic less often is not crowded out by another (e.g. two notice periods).
    if (!vectorSearchResults.message && includeDocIdentifiers.length > 1) {
      const covered = new Set(
        Array.from(uniqueSources.values()).map((source) =>
          sourceIdentifier(source)
        )
      );
      for (const identifier of includeDocIdentifiers) {
        if (covered.has(identifier)) continue;
        const extra = await VectorDb.performSimilaritySearch({
          namespace: workspace.slug,
          input: updatedMessage,
          LLMConnector,
          similarityThreshold: workspace?.similarityThreshold,
          topN: 2,
          filterIdentifiers: pinnedDocIdentifiers,
          includeIdentifiers: [identifier],
          excludeIdentifiers: excludeDocIdentifiers,
          rerank: false,
        });
        if (extra.message) continue;
        extra.sources.forEach((source) =>
          uniqueSources.set(`${sourceIdentifier(source)}::${source.text}`, source)
        );
        extra.contextTexts.forEach((text) => allContextTexts.add(text));
      }
    }
    
    if (!vectorSearchResults.message) {
      vectorSearchResults.sources = Array.from(uniqueSources.values());
      vectorSearchResults.contextTexts = Array.from(allContextTexts);
    }
  }

  // Failed similarity search if it was run at all and failed.
  if (!!vectorSearchResults.message) {
    writeResponseChunk(response, {
      id: uuid,
      type: "abort",
      textResponse: null,
      sources: [],
      close: true,
      error: vectorSearchResults.message,
    });
    return;
  }

  const { fillSourceWindow } = require("../helpers/chat");
  const filledSources = fillSourceWindow({
    nDocs: workspace?.topN || 4,
    searchResults: vectorSearchResults.sources,
    history: rawHistory,
    filterIdentifiers: pinnedDocIdentifiers,
    includeIdentifiers: includeDocIdentifiers,
    excludeIdentifiers: excludeDocIdentifiers,
  });

  // Why does contextTexts get all the info, but sources only get current search?
  // This is to give the ability of the LLM to "comprehend" a contextual response without
  // populating the Citations under a response with documents the user "thinks" are irrelevant
  // due to how we manage backfilling of the context to keep chats with the LLM more correct in responses.
  // If a past citation was used to answer the question - that is visible in the history so it logically makes sense
  // and does not appear to the user that a new response used information that is otherwise irrelevant for a given prompt.
  // TLDR; reduces GitHub issues for "LLM citing document that has no answer in it" while keep answers highly accurate.
  contextTexts = [...contextTexts, ...filledSources.contextTexts];
  sources = [...sources, ...vectorSearchResults.sources];

  // If in query mode and no context chunks are found from search, backfill, or pins -  do not
  // let the LLM try to hallucinate a response or use general knowledge and exit early
  if ((chatMode === "query" || includeDocuments.length > 0) && contextTexts.length === 0) {
    const textResponse =
      workspace?.queryRefusalResponse ??
      "There is no relevant information in this workspace to answer your query.";
    writeResponseChunk(response, {
      id: uuid,
      type: "textResponse",
      textResponse,
      sources: [],
      close: true,
      error: null,
    });

    await WorkspaceChats.new({
      workspaceId: workspace.id,
      prompt: message,
      response: {
        text: textResponse,
        sources: [],
        type: chatMode,
        attachments,
        includeDocuments,
        excludeDocuments,
      },
      threadId: thread?.id || null,
      include: false,
      user,
    });
    return;
  }

  // Save the prompt before calling the LLM so it stays in the thread even if
  // the response fails or the user leaves before it finishes.
  const { chat } = await WorkspaceChats.new({
    workspaceId: workspace.id,
    prompt: message,
    response: { text: "", sources: [], type: chatMode, attachments },
    threadId: thread?.id || null,
    user,
  });
  if (chat)
    writeResponseChunk(response, {
      uuid,
      type: "promptChatId",
      chatId: chat.id,
    });

  // Compress & Assemble message to ensure prompt passes token limit with room for response
  // and build system messages based on inputs and history.
  // Reuse the system prompt from routing pre-fetch when available.
  let systemPrompt =
    prefetchedContext?.systemPrompt ??
    (await chatPrompt(workspace, user, {
      prompt: updatedMessage,
      rawHistory,
      summary,
    }));

  // QueryPilot: never let the model talk about internal context labels.
  if (contextTexts.length > 0) {
    systemPrompt += `

Refer to documents by their names only. Never mention context numbers such as "Context 0" or "[CONTEXT 1]".`;
  }

  // QueryPilot: with two or more tagged documents, ask about each document on
  // its own first. A small model reliably answers from one document at a
  // time, then only has to combine the findings in its final answer.
  // Kept with the question (not the system prompt): when a long prompt is
  // too big for the model, the system prompt is trimmed first and these
  // findings were being cut out.
  let findingsNote = "";
  if (includeDocIdentifiers.length > 1) {
    const findings = await perDocumentFindings({
      LLMConnector,
      question: updatedMessage,
      sources,
      includeDocIdentifiers,
      search: (identifier) =>
        VectorDb.performSimilaritySearch({
          namespace: workspace.slug,
          input: updatedMessage,
          LLMConnector,
          similarityThreshold: workspace?.similarityThreshold,
          topN: Math.max(4, workspace?.topN || 4),
          filterIdentifiers: pinnedDocIdentifiers,
          includeIdentifiers: [identifier],
          excludeIdentifiers: excludeDocIdentifiers,
          rerank: false,
        }),
    });
    // Keep the chunks each document's own search found, so citations can
    // point at them too.
    const known = new Set(
      sources.map((source) => `${sourceIdentifier(source)}::${source.text}`)
    );
    const extraTexts = (findings.extraContextTexts || []).filter(
      (text) => !contextTexts.includes(text)
    );
    contextTexts = [...extraTexts, ...contextTexts];
    for (const source of findings.extraSources || []) {
      const key = `${sourceIdentifier(source)}::${source.text}`;
      if (known.has(key)) continue;
      known.add(key);
      sources.push(source);
    }
    if (findings.length > 0) {
      findingsNote = `Findings from each tagged document (each was checked on its own):
${findings.map((f) => `- ${f.title}: ${f.answer}`).join("\n")}

These findings were made by reading each document carefully and are reliable. Build your answer from them: include every finding that is not "NOT_FOUND", each with its document name exactly as written above. Never say a document or the context does not mention something that a finding answers. Only if a document's finding is "NOT_FOUND", say that document does not cover the question.`;
      console.log(
        `[perDocumentFindings] ${findings.length} findings added to the question`
      );
    }
  }

  // QueryPilot: when the context comes from more than one document, ask the
  // model to report each document's answer instead of picking just one.
  const contextDocCount = new Set(
    sources.map((source) => sourceIdentifier(source))
  ).size;
  if (contextDocCount > 1) {
    systemPrompt += `

When the context contains information from more than one document, check every document. If different documents give different answers, list each answer separately and name the document it comes from (for example: "HR Policy: 60 days; Vendor Contract: 30 days"). Do not choose only one answer when the documents differ.`;
  }


  const messages = await LLMConnector.compressMessages(
    {
      systemPrompt,
      userPrompt: findingsNote
        ? `${findingsNote}\n\nQuestion: ${updatedMessage}`
        : updatedMessage,
      contextTexts,
      chatHistory,
      attachments,
    },
    rawHistory
  );

  const reasoningEffort = await resolveReasoningEffort(
    LLMConnector,
    sessionReasoningEffort
  );

  // If streaming is not explicitly enabled for connector
  // we do regular waiting of a response and send a single chunk.
  if (LLMConnector.streamingEnabled() !== true) {
    console.log(
      `\x1b[31m[STREAMING DISABLED]\x1b[0m Streaming is not available for ${LLMConnector.constructor.name}. Will use regular chat method.`
    );
    const { textResponse, metrics: performanceMetrics } =
      await LLMConnector.getChatCompletion(messages, {
        user: user,
        reasoningEffort,
      });

    completeText = textResponse;
    metrics = addChatCostToMetrics(performanceMetrics, {
      routingMetadata,
      workspace,
      connector: LLMConnector,
    });
    writeResponseChunk(response, {
      uuid,
      sources,
      type: "textResponseChunk",
      textResponse: completeText,
      close: true,
      error: false,
      metrics,
    });
  } else {
    const stream = await LLMConnector.streamGetChatCompletion(messages, {
      user: user,
      reasoningEffort,
    });
    completeText = await LLMConnector.handleStream(response, stream, {
      uuid,
      sources,
    });
    metrics = addChatCostToMetrics(stream.metrics, {
      routingMetadata,
      workspace,
      connector: LLMConnector,
    });
  }

  // QueryPilot: mark which sources the answer actually used and the matching
  // sentences, so citations can show just those and highlight the lines.
  if (completeText?.length > 0 && sources.length > 0) {
    const { annotateSourcesWithAnswer } = require("../helpers/chat");
    sources = annotateSourcesWithAnswer(sources, completeText);
  }

  if (completeText?.length > 0) {
    const completedChat = {
      workspaceId: workspace.id,
      prompt: message,
      response: {
        text: completeText,
        sources,
        type: chatMode,
        attachments,
        metrics,
        includeDocuments,
        excludeDocuments,
      },
      threadId: thread?.id || null,
      user,
      include: true,
    };
    // The early save can fail, so fall back to creating the row here.
    const { chat: savedChat } = chat
      ? await WorkspaceChats.upsert(chat.id, completedChat)
      : await WorkspaceChats.new(completedChat);

    writeResponseChunk(response, {
      uuid,
      type: "finalizeResponseStream",
      close: true,
      error: false,
      chatId: savedChat?.id,
      metrics,
      sources,
    });
    return;
  }

  writeResponseChunk(response, {
    uuid,
    type: "finalizeResponseStream",
    close: true,
    error: false,
    metrics,
  });
  return;
}

async function resolveLLMConnector({
  workspace,
  message,
  user,
  thread,
  attachments,
}) {
  try {
    const result = await resolveProviderConnector({
      workspace,
      prompt: message,
      user,
      thread,
      attachments,
    });
    return { ...result, error: null };
  } catch (routerError) {
    return {
      connector: null,
      routingMetadata: null,
      prefetchedContext: null,
      error: `Model router error: ${routerError.message}`,
    };
  }
}


/**
 * QueryPilot: ask the question against each tagged document separately.
 * @returns {Promise<{title: string, answer: string}[]>}
 */
async function perDocumentFindings({
  LLMConnector,
  question,
  sources = [],
  includeDocIdentifiers = [],
  search = null,
}) {
  const groups = new Map();
  const addSource = (source) => {
    const id = sourceIdentifier(source);
    if (!includeDocIdentifiers.includes(id)) return;
    if (!groups.has(id))
      groups.set(id, { title: source.title || "Document", texts: [] });
    const group = groups.get(id);
    if (source.text && !group.texts.includes(source.text))
      group.texts.push(source.text);
  };
  sources.forEach(addSource);
  const extraSources = [];
  const extraContextTexts = [];

  // Search each tagged document on its own. The shared search can leave a
  // document with one weak chunk (e.g. a contents page), which made its
  // finding NOT_FOUND even when the document does answer the question.
  if (typeof search === "function") {
    for (const identifier of includeDocIdentifiers) {
      try {
        const result = await search(identifier);
        if (!result?.message) {
          (result?.sources || []).forEach((source) => {
            addSource(source);
            extraSources.push(source);
          });
          (result?.contextTexts || []).forEach((text) =>
            extraContextTexts.push(text)
          );
        }
      } catch (e) {
        console.log(`[perDocumentFindings] search failed: ${e.message}`);
      }
    }
  }

  // Two tagged documents can share a name (two "HR-Policy.docx" uploads).
  // Number them so neither the model nor the reader mixes them up.
  const groupList = Array.from(groups.values());
  const titleCount = {};
  groupList.forEach(({ title }) => (titleCount[title] = (titleCount[title] || 0) + 1));
  const seen = {};
  groupList.forEach((group) => {
    if (titleCount[group.title] > 1) {
      seen[group.title] = (seen[group.title] || 0) + 1;
      group.label = `${group.title} (#${seen[group.title]})`;
    } else group.label = group.title;
  });

  const findings = [];
  for (const { label, texts } of groupList) {
    try {
      const result = await LLMConnector.getChatCompletion(
        [
          {
            role: "system",
            content:
              "Answer the question using only the document text provided. The question may have several parts: answer every part this document covers and ignore the parts it does not. Reply in one to three short sentences. If the text answers no part of the question, reply exactly: NOT_FOUND",
          },
          {
            role: "user",
            content: `Document: ${label}\n\n${texts.join("\n\n")}\n\nQuestion: ${question}`,
          },
        ],
        { temperature: 0 }
      );
      const raw =
        typeof result === "string" ? result : result?.textResponse || "";
      // Thinking models put their reasoning in <think> tags; keep the answer only.
      const answer = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "").trim();
      if (answer) findings.push({ title: label, answer });
      console.log(`[perDocumentFindings] ${label}: ${answer.slice(0, 200)}`);
    } catch (e) {
      console.log(`[perDocumentFindings] ${label}: ${e.message}`);
    }
  }
  findings.extraSources = extraSources;
  findings.extraContextTexts = extraContextTexts;
  return findings;
}

module.exports = {
  VALID_CHAT_MODE,
  streamChatWithWorkspace,
};
