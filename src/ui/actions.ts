/**
 * The Assistant's per-item action, shared by the item pane (assistant.ts) and, from the bulk work,
 * the bulk window: which items are eligible, the running labels, and everything from building the
 * request to the parsed result for one item. Touches no view state; the caller stores the result.
 */
import {
  type CollectionSuggestion,
  type RelatedCandidate,
  type RelatedSuggestion,
  type TagProposal,
  collectionsRequest,
  parseCollectionProposal,
  parseRelatedProposal,
  parseSummary,
  parseTagProposal,
  relatedRequest,
  summaryNote,
  summaryRequest,
  tagsRequest,
} from "../assistant/actions.js";
import { send } from "../assistant/transport.js";
import type { ActionSettings } from "../assistant/zotero.js";
import {
  collectionChoices,
  collectionKeysOf,
  itemContext,
  libraryTags,
  relatedCandidates,
  transportDeps,
} from "../assistant/zotero.js";

export type ActionKind = "summary" | "tags" | "collections" | "related";

export const RUNNING_LABEL: Record<ActionKind, string> = {
  summary: "Summarising",
  tags: "Suggesting tags",
  collections: "Suggesting collections",
  related: "Looking for related items",
};

export function eligible(item: ZoteroAPI.Item | undefined): item is ZoteroAPI.Item {
  return Boolean(item && !item.deleted && (item.isRegularItem() || (item.isAttachment() && item.isTopLevelItem())));
}

export type ActionResult =
  | { status: "summary"; note: string; model: string; backend: string }
  | { status: "tags"; proposal: TagProposal; model: string; backend: string }
  | { status: "collections"; suggestions: CollectionSuggestion[]; model: string; backend: string }
  | { status: "related"; suggestions: RelatedSuggestion[]; model: string; backend: string };

/** Everything from building the request to the parsed result, for one item. Touches no state. */
export async function computeAction(
  item: ZoteroAPI.Item,
  kind: ActionKind,
  settings: ActionSettings,
  onCancel: (cancel: () => void) => void,
  existingTags?: string[],
): Promise<ActionResult> {
  const ctx = await itemContext(item, settings.contextChars);
  let candidates: RelatedCandidate[] = [];
  const request =
    kind === "summary"
      ? summaryRequest(ctx, settings.model, settings.maxTokens)
      : kind === "tags"
        ? tagsRequest(ctx, existingTags ?? (await libraryTags(item.libraryID)), settings.model, settings.maxTokens)
        : kind === "collections"
          ? collectionsRequest(ctx, collectionChoices(item.libraryID), settings.model, settings.maxTokens)
          : relatedRequest(ctx, (candidates = await relatedCandidates(item)), settings.model, settings.maxTokens);
  if (kind === "related" && !candidates.length) {
    return { status: "related", suggestions: [], model: settings.model, backend: settings.backend.label };
  }
  const message = await send(transportDeps(), settings.backend, request, { timeoutSeconds: settings.timeoutSeconds, onCancel });
  const meta = { model: message.model ?? settings.model, backend: settings.backend.label };
  if (kind === "summary") {
    const note = summaryNote(parseSummary(message), { ...meta, date: new Date().toISOString().slice(0, 10), ctx });
    return { status: "summary", note, ...meta };
  } else if (kind === "tags") {
    const proposal = parseTagProposal(message, existingTags ?? (await libraryTags(item.libraryID)), ctx.tags);
    return { status: "tags", proposal, ...meta };
  } else if (kind === "collections") {
    const suggestions = parseCollectionProposal(message, collectionChoices(item.libraryID), collectionKeysOf(item));
    return { status: "collections", suggestions, ...meta };
  } else {
    const suggestions = parseRelatedProposal(message, candidates, [item.key, ...item.relatedItems]);
    return { status: "related", suggestions, ...meta };
  }
}

/** The write-tool arguments that save a summary as this item's note, as the pane's Save as note uses. */
export function summaryNoteArgs(item: ZoteroAPI.Item, text: string): Record<string, unknown> {
  return item.isRegularItem()
    ? { text, parent_item_key: item.key, library_id: item.libraryID }
    : { text, collection_keys: collectionKeysOf(item), library_id: item.libraryID };
}
