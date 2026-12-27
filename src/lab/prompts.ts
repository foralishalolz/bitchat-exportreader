export const missions = {
  brief: [
    "Cross-source brief",
    "Build a concise case brief for review. Start with what the records directly establish. Connect messages to documents and investigator notes using specific times, actors and identifiers. Distinguish independent support from repeated copies. Cite each material point. Finish with unresolved conflicts and the single highest-value verification step.",
  ],
  chat_summaries: [
    "Reconstruct timeline",
    "Reconstruct the sequence in IST with original message IDs and source indices. Cross-check chat claims against records from other platforms. Preserve conflicting dates and undated material separately. For each turning point cite the contemporaneous source. Identify where the sequence remains uncertain.",
  ],
  patterns: [
    "Compare patterns",
    "Identify repeated sequences across sources. For each, give the count in this selection, dates, exceptions, a competing explanation and records that would disprove it. Distinguish changes in coverage from changes in behavior. Never generalize beyond the supplied records.",
  ],
  entity_extraction: [
    "Trace connections",
    "Extract exact names, handles, account references, locations, payments and dates. For each proposed link identify both endpoints, the action, direction, time, independent sources and unresolved ambiguity. Keep lookalike identifiers distinct. Cite the underlying records.",
  ],
  hypotheses: [
    "Challenge a theory",
    "State the central claim, then test it against at least one plausible alternative. For each explanation list supporting evidence, contrary evidence, dependencies and missing observations. Which single new record would best distinguish them? Cite source references.",
  ],
  missing_data: [
    "Plan verification",
    "Find the most consequential contradictions and evidence gaps. For each, cite the conflicting records or boundary observations, explain why it matters, and write one neutral clarification question. Rank verification steps by how much the answer could change the conclusion.",
  ],
  psychology: [
    "Review interactions",
    "Compare observable language, timing, commitments and responses in context. Cite examples and counterexamples. Keep intent, personality, motives and diagnoses separate from observed conduct. Explain possible recording gaps.",
  ],
  scenarios: [
    "Explore scenarios",
    "Given only the dated observations, describe two plausible next developments over the next seven days relative to the last observation. For each, cite the basis, explain assumptions, name the earliest observable indicator and a disconfirming result. If the history is insufficient or stale, say so. Avoid personal risk scores or claims of future criminal conduct.",
  ],
} as const;
export type Mission = keyof typeof missions;
export const templates = Object.keys(missions) as Mission[];
