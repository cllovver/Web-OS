// nsh — the Nimbus shell. Importing this module registers every command.
import './cmd-text.js';
import './cmd-files.js';
import './cmd-system.js';
export { Shell, Input, Interrupt, BUILTINS, BUILTIN_DOCS, quote } from './shell.js';
export { COMMANDS, GROUPS, manPage } from './registry.js';
export { docOf, TOPICS, allDocs } from './cmd-system.js';
