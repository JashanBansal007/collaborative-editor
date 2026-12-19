/** Wire format, matching the y-websocket protocol plus one server control type. */
export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_CONTROL = 2;

/** Close code the server uses to tell clients their document was replaced. */
export const CLOSE_DOCUMENT_RESET = 4001;
