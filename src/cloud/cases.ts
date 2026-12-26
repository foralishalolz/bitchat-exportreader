import { need } from "./client";

export type Role = "admin" | "investigator" | "viewer";
export type CaseType =
  "relationship" | "fraud_money" | "missing_person" | "harassment" | "business_dispute" | "crime" | "general";

export interface CaseRow {
  id: string;
  title: string;
  case_type: CaseType;
  description: string;
  status: "open" | "closed" | "archived";
  created_at: string;
  updated_at: string;
  members: number;
  deleted_at: string | null;
  role: Role;
}

export const CASE_TYPES: { v: CaseType; label: string; entities: string; checklist: string[] }[] = [
  {
    v: "relationship",
    label: "Relationship",
    entities: "people, usernames, phones, places, dates",
    checklist: [
      "Establish who initiates and who withdraws",
      "Map silence periods and their triggers",
      "Check for contradictions across chats",
      "Record the emotional turning points",
    ],
  },
  {
    v: "fraud_money",
    label: "Fraud / money",
    entities: "wallets, UPI / bank details, amounts, rates, URLs, phones",
    checklist: [
      "List every wallet and payment reference",
      "Reconcile amounts against stated deals",
      "Identify intermediaries and their handles",
      "Note deadlines and missed payments",
    ],
  },
  {
    v: "missing_person",
    label: "Missing person",
    entities: "phones, locations, dates, last-seen times, contacts",
    checklist: [
      "Establish the last confirmed message",
      "Map places mentioned and their times",
      "List contacts who went silent at the same time",
      "Request any media and call logs that are missing",
    ],
  },
  {
    v: "harassment",
    label: "Harassment",
    entities: "usernames, phones, URLs, dates, repeated phrases",
    checklist: [
      "Count contacts by sender and by day",
      "Capture escalation timestamps",
      "Preserve threats verbatim with citations",
      "Note accounts used to reach the victim",
    ],
  },
  {
    v: "business_dispute",
    label: "Business dispute",
    entities: "organisations, amounts, contracts, dates, emails",
    checklist: [
      "Establish the agreed terms and the dates",
      "Track each promise and whether it was kept",
      "Separate evidence from inference in the summary",
      "Request the contracts and payment records",
    ],
  },
  {
    v: "crime",
    label: "Crime",
    entities: "people, locations, records",
    checklist: [
      "Establish the sequence of events",
      "Verify sources independently",
      "Identify gaps in the timeline",
      "Document competing explanations",
    ],
  },
  {
    v: "general",
    label: "General",
    entities: "all entity types",
    checklist: [
      "Triage chats for relevance",
      "Build the timeline of key events",
      "Form and test hypotheses",
      "Prepare the brief",
    ],
  },
];

export const typeInfo = (v: CaseType) => CASE_TYPES.find((t) => t.v === v)!;
export type Person = { id: string; email: string; role: Role; created_at: string; removed_at: string | null };
export type Invite = { email: string; role: Role; expires_at: string; revoked_at: string | null };
export type Details = { case: CaseRow; people: Person[]; invitations: Invite[] };
export type Entry = {
  id: number;
  email: string;
  action: string;
  entity: string;
  entity_id: string;
  created_at: string;
  detail: { email?: string; role?: string; to?: string };
};
export type Change =
  "create" | "status" | "edit" | "delete" | "restore" | "invite" | "revoke" | "role" | "remove" | "reinstate";
export type Values = Record<string, string | number>;
async function rpc<T>(op: Change | "list" | "activity" | "view", id?: string, args: Values = {}): Promise<T> {
  const { data, error } = await need()
    .rpc("case_workspace", { op, p_case: id ?? null, args })
    .abortSignal(AbortSignal.timeout(20000));
  if (error) throw new Error(error.message);
  return data as T;
}
export const listCases = () => rpc<CaseRow[]>("list");
export const getCase = (id: string) => rpc<Details>("view", id);
export const auditLog = (id: string, before?: number) => rpc<Entry[]>("activity", id, before ? { before } : {});
export const change = (op: Change, id?: string, args?: Values) => rpc<{ id: string }>(op, id, args);
