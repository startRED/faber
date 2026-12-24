---
id: expense-tracker
title: A small app from an empty folder, then a change to it
kind: project
fixture: empty
proof: expenses
then: Now show me where the money goes: under the list, a summary with the total of each category, biggest first, leaving out categories with nothing in them. Put that calculation in calc.js too, as `byCategory(expenses)`, which returns a list of `{ category, cents }` in that order. I also want to delete an expense I typed wrong, and the total and the summary must follow. Everything that already worked must keep working. Add tests for the new part and make sure all the tests pass.
---
Build me a small expense tracker as a web page in this empty folder. I open index.html straight from the disk: no dependencies, no build step and nothing loaded from the internet. I type a description, an amount and a category (food, transport, home or other), press Add, and see the list and the total. What I added must still be there when I open the page again.

Keep the calculations apart from the page, in calc.js: a plain script the page loads and that Node can also `require`. An expense is `{ description, cents, category }`. It has `parseAmount(text)`, which turns `12.50`, `12,50` or `7` into whole cents and throws on anything else, zero and negative amounts included, and `total(expenses)`, which returns the sum in cents. Write tests that run with `node --test`, run them and make sure they pass.
