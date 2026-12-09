// Frozen pre-ledger schema (R01 baseline). Never edit after delivery; append migrations instead.
export const BASELINE_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'America/New_York',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_personalization (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      profile_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 0,
      allow_cloud INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      done_enough_condition TEXT NOT NULL DEFAULT 'Complete 1 study loop and capture 1 actionable next step.',
      priorities_json TEXT NOT NULL DEFAULT '[]',
      last_active_space_id TEXT,
      last_active_screen TEXT NOT NULL DEFAULT 'today',
      spending_cap_usd REAL NOT NULL DEFAULT 20.0,
      embedding_model_version TEXT NOT NULL DEFAULT 'local-hash-v1',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      template_type TEXT NOT NULL DEFAULT 'study_research',
      icon TEXT NOT NULL DEFAULT 'BookOpen',
      color TEXT NOT NULL DEFAULT '#38bdf8',
      local_only INTEGER NOT NULL DEFAULT 0,
      active_tab TEXT NOT NULL DEFAULT 'overview',
      scroll_pos INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      trashed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inbox_items (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL DEFAULT 'text',
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      url TEXT,
      source_id TEXT,
      suggested_space_id TEXT,
      suggested_reason TEXT,
      assigned_space_id TEXT,
      status TEXT NOT NULL DEFAULT 'unassigned',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_page_id TEXT,
      record_id TEXT,
      title TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'FileText',
      blocks_json TEXT NOT NULL DEFAULT '[]',
      plain_text TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      provenance_json TEXT,
      trashed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS page_revisions (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      title TEXT NOT NULL,
      blocks_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      default_view TEXT NOT NULL DEFAULT 'table',
      board_group_property TEXT NOT NULL DEFAULT 'status',
      calendar_date_property TEXT NOT NULL DEFAULT 'date',
      stages_json TEXT NOT NULL DEFAULT '["Idea","Research","Outline","Script","Recording","Editing","Scheduled","Published"]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS property_definitions (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      name TEXT NOT NULL,
      prop_type TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      page_id TEXT,
      title TEXT NOT NULL,
      properties_json TEXT NOT NULL DEFAULT '{}',
      trashed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS record_property_values (
      id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
      property_id TEXT NOT NULL REFERENCES property_definitions(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      value_text TEXT,
      value_number REAL,
      value_bool INTEGER,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL,
      origin_url TEXT,
      author_channel TEXT,
      original_filename TEXT,
      storage_key TEXT,
      mime_type TEXT,
      current_version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ready',
      status_message TEXT,
      youtube_use_type TEXT DEFAULT 'learning',
      trashed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_versions (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      extraction_method TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_chunks (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      source_version_id TEXT NOT NULL REFERENCES source_versions(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      evidence_id TEXT NOT NULL,
      content TEXT NOT NULL,
      page_number INTEGER,
      section_heading TEXT,
      timestamp_start TEXT,
      timestamp_end TEXT,
      embedding_json TEXT,
      embedding_model TEXT NOT NULL DEFAULT 'local-hash-v1',
      created_at TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS source_chunks_fts USING fts5(
      chunk_id UNINDEXED,
      source_id UNINDEXED,
      user_id UNINDEXED,
      evidence_id UNINDEXED,
      title,
      section_heading,
      content
    );

    CREATE TABLE IF NOT EXISTS source_space_links (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      progress_pct INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(source_id, space_id)
    );

    CREATE TABLE IF NOT EXISTS ingestion_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      step_log_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      attempts INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      estimated_minutes INTEGER NOT NULL DEFAULT 15,
      due_date TEXT,
      steps_json TEXT NOT NULL DEFAULT '[]',
      linked_page_ids_json TEXT NOT NULL DEFAULT '[]',
      linked_artifact_id TEXT,
      trashed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      artifact_type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      provenance_json TEXT NOT NULL DEFAULT '{}',
      linked_topic_id TEXT,
      linked_record_id TEXT,
      trashed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS citations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_version_id TEXT NOT NULL,
      source_version INTEGER NOT NULL,
      chunk_id TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      quote TEXT NOT NULL,
      page_number INTEGER,
      timestamp_start TEXT,
      section_heading TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'sources_only',
      scope_type TEXT NOT NULL DEFAULT 'selected_sources',
      selected_source_ids_json TEXT NOT NULL DEFAULT '[]',
      provider_id TEXT NOT NULL DEFAULT 'gemini',
      model_id TEXT NOT NULL DEFAULT 'gemini-3.8-flash',
      preset_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      mode TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      scope_summary TEXT NOT NULL DEFAULT '',
      citations_json TEXT NOT NULL DEFAULT '[]',
      conflicts_json TEXT NOT NULL DEFAULT '[]',
      context_summarized INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_connections (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_key TEXT NOT NULL,
      display_name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      encrypted_api_key TEXT,
      masked_key TEXT,
      default_model TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      consent_acknowledged INTEGER NOT NULL DEFAULT 0,
      allow_fallback INTEGER NOT NULL DEFAULT 0,
      last_test_status TEXT NOT NULL DEFAULT 'unverified',
      last_test_message TEXT,
      capabilities_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, provider_key)
    );

    CREATE TABLE IF NOT EXISTS model_configs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_key TEXT NOT NULL,
      model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      context_window INTEGER NOT NULL DEFAULT 32768,
      supports_streaming INTEGER NOT NULL DEFAULT 1,
      supports_tools INTEGER NOT NULL DEFAULT 1,
      supports_structured INTEGER NOT NULL DEFAULT 1,
      supports_vision INTEGER NOT NULL DEFAULT 0,
      supports_embeddings INTEGER NOT NULL DEFAULT 0,
      input_price_per_1m REAL,
      output_price_per_1m REAL,
      pricing_date TEXT DEFAULT '2026-11-13',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_presets (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      preset_key TEXT NOT NULL,
      name TEXT NOT NULL,
      allowed_purpose TEXT NOT NULL,
      typical_output TEXT NOT NULL,
      preferred_provider TEXT NOT NULL DEFAULT 'gemini',
      preferred_model TEXT NOT NULL DEFAULT 'gemini-3.8-flash',
      system_instructions TEXT NOT NULL,
      max_tool_calls INTEGER NOT NULL DEFAULT 4,
      max_duration_sec INTEGER NOT NULL DEFAULT 30,
      max_cost_usd REAL NOT NULL DEFAULT 0.50,
      preferences_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      preset_key TEXT NOT NULL,
      provider_key TEXT NOT NULL,
      model_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      output_text TEXT NOT NULL DEFAULT '',
      proposals_json TEXT NOT NULL DEFAULT '[]',
      tool_calls_count INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tool_actions (
      id TEXT PRIMARY KEY,
      agent_run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tool_name TEXT NOT NULL,
      args_summary TEXT NOT NULL,
      result_summary TEXT NOT NULL,
      applied_status TEXT NOT NULL DEFAULT 'logged',
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS study_topics (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      order_index INTEGER NOT NULL DEFAULT 0,
      exam_objective_code TEXT,
      exam_origin TEXT,
      exam_version TEXT,
      coverage_status TEXT NOT NULL DEFAULT 'partial',
      opened_read INTEGER NOT NULL DEFAULT 0,
      demonstrated_recall INTEGER NOT NULL DEFAULT 0,
      learn_summary TEXT NOT NULL DEFAULT '',
      worked_example TEXT NOT NULL DEFAULT '',
      learner_explanation TEXT NOT NULL DEFAULT '',
      concept_outline TEXT NOT NULL DEFAULT '',
      linked_source_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      topic_id TEXT NOT NULL REFERENCES study_topics(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_type TEXT NOT NULL DEFAULT 'multiple_choice',
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      correct_answer TEXT NOT NULL,
      option_explanations_json TEXT NOT NULL DEFAULT '{}',
      supporting_evidence_id TEXT,
      supporting_source_id TEXT,
      in_missed_queue INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL REFERENCES study_topics(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      submitted_answer TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      user_overridden INTEGER NOT NULL DEFAULT 0,
      confidence_rating INTEGER NOT NULL DEFAULT 3,
      error_classification TEXT,
      feedback TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_schedules (
      id TEXT PRIMARY KEY,
      topic_id TEXT NOT NULL REFERENCES study_topics(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      interval_days INTEGER NOT NULL DEFAULT 1,
      repetition_count INTEGER NOT NULL DEFAULT 0,
      ease_factor REAL NOT NULL DEFAULT 2.5,
      next_due_at TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'America/New_York',
      manual_override INTEGER NOT NULL DEFAULT 0,
      last_reviewed_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(topic_id)
    );

    CREATE TABLE IF NOT EXISTS usage_events (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_key TEXT NOT NULL,
      model_id TEXT NOT NULL,
      activity_type TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL,
      pricing_date TEXT,
      status TEXT NOT NULL DEFAULT 'success',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_grid_layouts (
      space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      layout_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS google_calendar_connections (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      tokens TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reader_voice_connections (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      encrypted_key TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reader_voice_provider_connections (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      PRIMARY KEY(user_id, provider)
    );

    CREATE TABLE IF NOT EXISTS social_connections (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      encrypted_credentials TEXT NOT NULL,
      masked_label TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY(user_id, platform)
    );

    CREATE TABLE IF NOT EXISTS social_posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
      platform TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      recipient TEXT NOT NULL DEFAULT '',
      media_name TEXT NOT NULL DEFAULT '',
      privacy_status TEXT NOT NULL DEFAULT 'private',
      tags_json TEXT NOT NULL DEFAULT '[]',
      reply_to_id TEXT NOT NULL DEFAULT '',
      linked_record_id TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      external_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `;
