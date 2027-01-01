// What a command answers when it failed for a reason nobody foresaw: what it did not do, in words the person can use. A
// refusal says its own key and never comes here; the reason itself goes to the log.
import type { CommandName } from '../contract/commands.ts';

const KEYS = {
  'error.changes.read': ['changes', 'change_patch', 'answer_changes', 'answer_change_patch', 'commit_files'],
  'error.chat.deleteFailed': ['remove_damaged_conversation'],
  'error.commit.failed': ['commit_local'],
  'error.bring.failed': ['commit_bring'],
  'error.conversationGone': [
    'conversation', 'conversation_headers', 'wake_wait', 'pick_up', 'site_tabs', 'tool_image', 'site_pictures', 'answer_pictures', 'project_rooms',
  ],
  'error.copy.failed': ['send', 'branch', 'branch_here', 'remove'],
  'error.export.read': ['conversation_markdown'],
  'error.export.write': ['export_conversation'],
  'error.file.show': ['show_damaged_conversation'],
  'error.instruction.file': ['read_instruction_file'],
  'error.lesson.unavailable': ['learn_from_answer'],
  'error.localModel.start': ['local_use'],
  'error.media.gone': ['media_grant'],
  'error.memory.read': ['project_memory', 'project_lessons'],
  'error.memory.write': ['edit_project_memory', 'change_lesson', 'answer_lesson'],
  'error.messageGone': ['request_deliveries', 'versions', 'visual_answers', 'visual_pieces', 'tool_detail'],
  'error.pr.mergeFailed': ['pr_merge'],
  'error.pr.read': ['pr_view'],
  'error.projectSettings.read': ['project_settings'],
  'error.projectSettings.write': ['trust_project_rules'],
  'error.rewind.storage': ['rewind_points', 'rewind_redos', 'rewind_redo_preview', 'rewind_recover', 'rewind_preview', 'rewind_restore', 'rewind_redo'],
  'error.session.refused': ['conversation_steps', 'conversation_command_results', 'continue_project_summary'],
  'error.settings.loadFailed': ['hook_list'],
  'error.skills.read': ['project_skills'],
  'error.skills.write': ['set_project_skill', 'remove_project_skill'],
  'error.store.read': ['search_messages', 'prompt_history', 'global_memory_list'],
  'error.store.write': [
    'save_piece_value', 'move_to_project', 'remove_project', 'global_memory_add', 'global_memory_remove', 'global_memory_promote', 'global_memory_dismiss',
    'local_models', 'install_local_engine', 'local_download', 'choose_local_folder', 'add_local_model', 'save_local_model', 'remove_local_model', 'choose_local_engine',
    'model_instructions', 'save_model_instruction', 'remove_model_instruction',
  ],
  'error.terminal.close': ['terminal_close'],
  'error.terminal.none': ['terminal_write', 'terminal_resize'],
  'error.terminal.open': ['terminal_open'],
  'reason.runApp.launch': ['run_app_start', 'run_app_confirm'],
} as const satisfies Record<string, readonly CommandName[]>;

export const LOST: ReadonlyMap<string, string> = new Map(Object.entries(KEYS).flatMap(([key, commands]) => commands.map((command): [string, string] => [command, key])));
/** The key of the command's own loss; the ones that have none say only that the answer was no good. */
export const lostKey = (command: string): string => LOST.get(command) ?? 'error.host.badReply';
