// What an AI may do on the person's computer: working-folder decisions and OS sandbox configuration. Unsupported shell syntax
// fails closed. The parts are in `permissions/`; this is the one place other code takes them from.
export { connectStoreRoots, guarded, type Permissions, type StoreRoots } from './permissions/ports.ts';
export { ENGINE_NOTES, FABER_RECORDS, claudeRulePath, credentialPiece, leavesFolder, relocatedCredentials, relocatedSignIns, secret, type Var } from './permissions/places.ts';
export { planBoundary, planPaths, planProbe, type Boundary, type Demand, type Why } from './permissions/boundary.ts';
export { editsOwnCopy, namesRecord, storeEditRules, type Landing } from './permissions/names.ts';
export { deniesDataWrite, landing, landings, namesProtected, touchesCredentials, touchesSignIn } from './permissions/request.ts';
export { hostWriteAllowed } from './permissions/links.ts';
export { checkedFolder, cleanTmp, forbiddenFolder, hasTmp, prepareTmp, unattendedRoot, workingRoot } from './permissions/folders.ts';
export { childEnv, dataSandboxConfig, keepReadOnly, managedCopyConfig, sandboxConfig } from './permissions/sandbox.ts';
export { guardedCommandArgv, guardedCopyInput, guardedInput, type Approved, type OwnCopy, type Resolve } from './permissions/guarded.ts';
export { allows, checkedInput, commandArgv, faberCommand, type Checked } from './permissions/commands.ts';
