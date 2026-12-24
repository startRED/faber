# HTML and links in a reply

What a reply's text may put on the screen, and how a link says where it goes. Part of the [conversation](conversation.md).

- Everything a reply, a plan, a helper's brief or a report draws passes DOMPurify in one place, `tidy` in `ui/markdown.tsx`.
- An answer is drawn in the same window as Faber's own warnings and buttons, so its HTML may format text and nothing more.
  Styles, forms, fields, dialogs, ids, roles, foreign classes and data, and whatever lets a drawing or a formula stand
  outside its place are dropped, and the words inside them stay as plain text. The one field left is the disabled box of a
  task list. Tables, code blocks, file links and plain tags such as `<kbd>` or `<details>` draw as before.
- The box an answer is drawn in (`.reply-text`) cuts whatever would paint past its edge, so a way out that nobody listed
  still cannot reach the cards and buttons around it.
- A web link's tooltip is always the real address, site first and in its plain spelling (`xn--…` for a name in another
  alphabet), never a title the answer wrote.
- When a link's words read as another site's address, or mix two alphabets in one, the real site stands beside them:
  "github.com/login (other.example)". Ordinary words, file names and names such as `console.log` get only the tooltip; a
  name that ends as a site does (`ASP.NET`, `Array.of`) counts as one.
- The words of a web link are drawn as they read: only plain emphasis and code stay inside it, a picture or drawing gives way
  to its words, and marks that turn the order of letters are dropped. A link left with no words shows its site.
- Right-click on a link offers **Copy link address**, before Copy, which copies the whole answer.

Proof: `tests/ui/calm.check.ts` (`cannot restyle the window`, `says where it really goes`), and in the real window
`testkit/src/screen/visual_network.rs` (`reply_network`): a reply's style asks for no picture, sheet or font of another
computer, and Faber's own content policy blocks the same style when it is put in the page without a reply.
