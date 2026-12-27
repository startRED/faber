// Which files a click may hand to another program: what people read, see and hear, never what runs.
const KINDS = /\.(?:html?|svg|png|jpe?g|gif|webp|avif|bmp|pdf|docx|xlsx|pptx|odt|ods|odp|rtf|epub|csv|tsv|txt|md|mp4|webm|mp3|wav|ogg|m4a|flac|opus)$/i;
export const opensOutside = (path: string): boolean => KINDS.test(path);
