interface ObservedGroupAuthority {
  group_id: string;
  assignment_id: string;
  assignment_epoch: number;
  access_revision: number;
  rule_revision: number;
}
interface ObservedFundedWork {
  owner_tenant_id: string;
  work_key: string;
}

export interface ObservedSagaTables {
  first_funding_claims: ObservedFundedWork &
    ObservedGroupAuthority & {
      claim_id: string;
      owner_connection_id: string;
      chat_key: string;
      request_operation_id: string;
      reservation_id: string;
      resource_payload: string;
      worker_fence: number;
      created_at: string;
    };
  group_work_attempts: ObservedFundedWork &
    ObservedGroupAuthority & {
      attempt_id: string;
      funding_claim_id: string;
      target_key: string;
      cache_revision: number;
      source_cache_revision: number;
      source_revision: string;
      context_revision: string;
      memory_revision: string;
      model_revision: string;
      prompt_revision: string;
      reply_language: string;
      provider: "openai" | null;
      input_digest: string;
      reserved_at: string;
      deadline_at: string;
      state: "reserved" | "known" | "unknown" | "failed" | "not_requested";
      input_tokens: number | null;
      output_tokens: number | null;
      total_tokens: number | null;
      result_kind: string | null;
      settled_at: string | null;
    };
  group_suggestion_receipts: {
    receipt_id: string;
    attempt_id: string;
    disposition: "published" | "no_suggestion";
    publication_id: string | null;
    slot_generation: number | null;
    result_digest: string;
    created_at: string;
  };
  batch_terminal_acceptances: ObservedGroupAuthority & {
    acceptance_id: string;
    owner_tenant_id: string;
    database_name: string;
    batch_id: string;
    candidate_id: string;
    candidate_digest: string;
    acceptance_digest: string;
    registration_id: string;
    source_link_id: string;
    owner_connection_id: string;
    local_connection_id: string;
    connection_generation: string;
    link_epoch: string;
    source_cache_revision: number;
    reservation_id: string;
    resource_payload: string;
    worker_fence: number;
    terminal_payload: string;
    accepted_at: string;
  };
}
