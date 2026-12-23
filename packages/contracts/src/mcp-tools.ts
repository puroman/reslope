export const mcpTools = [
  ["reslope_guide", "Agent guide"],
  ["reslope_connection", "Connection information"],
  ["reslope_publish", "Publish an artifact"],
  ["reslope_update", "Update an artifact"],
  ["reslope_edit", "Edit a file"],
  ["reslope_connector_run", "Run a Live connector"],
  ["reslope_connector_status", "Get Live connector status"],
  ["reslope_find", "Find artifacts"],
  ["reslope_tags", "Tags"],
  ["reslope_set_preview", "Set feed preview"],
  ["reslope_folders", "List my folders"],
  ["reslope_move", "Move to folder"],
  ["reslope_get_artifact", "Get an artifact"],
  ["reslope_read", "Read an artifact"],
  ["reslope_grep", "Grep an artifact"],
  ["reslope_templates", "Find templates"],
  ["reslope_fork", "Fork an artifact"],
  ["reslope_get_visibility", "Get access settings"],
  ["reslope_set_visibility", "Set main-link access"],
  ["reslope_revoke_share", "Revoke an independent share"],
  ["reslope_share", "Create an independent share link"],
  ["reslope_set_lifecycle", "Set artifact lifecycle"],
  ["reslope_set_official", "Set official version"],
  ["reslope_clear_official", "Clear official version"],
  ["reslope_restore_version", "Restore a version"],
  ["reslope_delete", "Delete an artifact"],
  ["reslope_export", "Export an artifact"],
  ["reslope_feedback", "Open feedback"],
  ["reslope_comments_list", "List comments"],
  ["reslope_comment_read", "Read a discussion"],
  ["reslope_comment_image", "Read comment image"],
  ["reslope_comment_result", "Link a comment result"],
  ["reslope_comment_status", "Resolve or reopen a discussion"],
  ["reslope_comment_context", "Read comment context"],
  ["reslope_operation_status", "Publication status"],
  ["reslope_upload_retry", "Retry package processing"],
  ["reslope_upload_status", "Upload progress"],
  ["reslope_upload_start", "Start an upload"],
  ["reslope_upload_link", "Get a shell upload link"],
  ["reslope_upload_write", "Write upload content"],
  ["reslope_upload_cancel", "Cancel an upload"],
] as const;

export const dataMcpTools = [
  ["reslope_data_read", "Read artifact data"],
  ["reslope_data_write", "Write artifact data"],
] as const;

export const readOnlyMcpTools: ReadonlySet<string> = new Set(["reslope_guide", "reslope_templates", "reslope_feedback", "reslope_comment_image", "reslope_comments_list", "reslope_comment_read", "reslope_comment_context",
  "reslope_get_visibility", "reslope_folders", "reslope_operation_status", "reslope_upload_status", "reslope_connection", "reslope_find", "reslope_get_artifact", "reslope_read", "reslope_grep", "reslope_export",
  dataMcpTools[0][0], "reslope_connector_status",
]);

/** Names from before 0.3.0. Calls still work for one release; tools/list shows only the new names. */
export const legacyMcpToolNames: Readonly<Record<string, string>> = {
  reslope_get_site: "reslope_get_artifact",
  reslope_rollback: "reslope_restore_version",
};
