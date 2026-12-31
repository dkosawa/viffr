export type McpAccess = 'full' | 'read-only' | 'notes' | 'viffs';

/** Applied to both discovery and dispatch; calling a hidden tool directly cannot bypass the preset. */
export function allowsTool(access: McpAccess, name: string, readOnly: boolean, scoped = false) {
  // These change things shared by every workspace.
  if (scoped && ['workspace_create', 'special_agent_create', 'special_agent_update'].includes(name)) return false;
  if (access === 'full') return true;
  if (access === 'read-only') return readOnly;
  return name.startsWith(access === 'notes' ? 'notes_' : 'viff') || ['workspaces_list', 'connections_list'].includes(name);
}

export interface McpToolSummary { name: string; summary: string; readOnly: boolean }
const reads = (name: string, summary: string): McpToolSummary => ({ name, summary, readOnly: true });
const changes = (name: string, summary: string): McpToolSummary => ({ name, summary, readOnly: false });

/** Short descriptions for people, shown in Settings. AI clients get the fuller ones defined with each tool. */
export const mcpToolGroups: readonly { title: string; tools: readonly McpToolSummary[] }[] = [
  { title: 'Workspaces', tools: [
    reads('workspaces_list', 'List your workspaces.'),
    changes('workspace_create', 'Create a workspace, with terminals already started if you like.'),
    changes('workspace_theme_set', 'Set or remove a workspace’s background image.'),
    reads('connections_list', 'List the other machines Viffr is set up to reach.'),
  ] },
  { title: 'Terminals', tools: [
    reads('terminals_list', 'List terminals and whether each is running.'),
    reads('terminal_types_list', 'List the kinds of terminal you can start, including custom ones.'),
    changes('terminal_create', 'Start a terminal, such as Claude Code, Codex or a shell.'),
    reads('terminal_read', 'Read what a terminal shows.'),
    changes('terminal_write', 'Type text or press keys in a terminal.'),
    changes('terminal_auto_approval_set', 'Turn auto-approve on or off for an AI terminal.'),
    changes('terminal_rename', 'Rename a terminal.'),
    changes('terminal_resize', 'Change how many columns and rows a terminal has.'),
    changes('terminal_stop', 'Stop a terminal but keep its record and output.'),
    changes('terminal_kill', 'Remove a terminal for good and end everything it started.'),
  ] },
  { title: 'Terminal windows', tools: [
    reads('terminal_windows_list', 'See where terminal windows are and how big they are.'),
    changes('terminal_windows_set', 'Move, resize, minimize, restore or close terminal windows.'),
    changes('terminal_grid_arrange', 'Arrange existing terminals in a grid.'),
    changes('terminal_grid_create', 'Start several terminals and lay them out in a grid.'),
  ] },
  { title: 'Special agents', tools: [
    reads('special_agents_list', 'List your saved special agents and their prompts.'),
    changes('special_agent_create', 'Save a new special agent with its own icon and prompt.'),
    changes('special_agent_update', 'Change a special agent’s name, icon, description or prompt.'),
  ] },
  { title: 'Debates', tools: [
    reads('debate_agents_list', 'List the AIs that can take part in a debate.'),
    changes('debate_start', 'Start a debate between AIs and save it as a viff.'),
    reads('debate_wait', 'Wait for the next turn in a debate.'),
    changes('debate_reply', 'Give an argument when it’s this AI’s turn.'),
    changes('debate_finish', 'Record the final result of a debate.'),
    changes('debate_stop', 'End a debate early, keeping the turns so far.'),
    reads('debates_list', 'List recent debates and their status.'),
  ] },
  { title: 'Notes', tools: [
    reads('notes_list', 'List the notes in a workspace.'),
    reads('notes_search', 'Search note titles and text.'),
    reads('notes_read', 'Read a note.'),
    changes('notes_create', 'Create a note.'),
    changes('notes_append', 'Add text to the end of a note.'),
    changes('notes_update', 'Replace a note’s title or contents.'),
    changes('notes_create_snippet', 'Save a passage from a note so it can be referred to later.'),
    reads('notes_get_snippet', 'Look up a saved passage.'),
  ] },
  { title: 'Viffs', tools: [
    reads('viffs_list', 'List the viffs in a workspace. Viffs are saved records of work.'),
    changes('viff_create', 'Create an empty viff.'),
    reads('viff_read', 'List the entries in a viff.'),
    changes('viff_entry_create', 'Add an entry to a viff, with files if needed.'),
    reads('viff_entry_read', 'Read an entry and list its files.'),
    changes('viff_entry_describe', 'Write or replace an entry’s main text.'),
    reads('viff_file_read', 'Read a file in an entry.'),
    changes('viff_file_write', 'Add or replace a file in an entry.'),
    changes('viff_file_delete', 'Delete a file from an entry.'),
  ] },
  { title: 'Workspace apps', tools: [
    reads('workspace_apps_list', 'List the apps made for a workspace.'),
    reads('workspace_app_read', 'Read an app’s saved data and results.'),
    reads('workspace_app_preview', 'Try a change to an app’s data without saving it.'),
    changes('workspace_app_update', 'Save a change to an app’s data.'),
    changes('workspace_app_save_analysis', 'Attach the AI’s written analysis to an app.'),
  ] },
];
