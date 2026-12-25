// The bottom layer of Faber's engine: the conversation model and the types it names, processes, routing and events. Nothing
// here knows about windows or screens. Modules are imported by their own paths.

/** Lowercase hex of a digest or any bytes, the form every stored and compared hash uses. */
export const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
