# Chalk

A whiteboard in your browser that you share with Claude Code. Type `/chalk how does login work` and Claude draws it; click a part on the board, type, and it goes to the same chat. Until you ask, it stays out of the way.

What it does in Claude Code:

- adds three drawing tools (`show`, `change`, `compare`) and the command `/chalk`: with words it draws them, alone it opens the board
- keeps pictures, questions and answers in `~/chalk` (set `CHALK_FOLDER` for another place)
- sends what you type on the board into the chat as your prompt
- refuses code edits while a design on the board waits for your yes

## Getting a new version

The board's website updates by itself. The plugin does not: until you update it, Claude keeps the old behaviour. Your pictures in `~/chalk` are kept either way.

```sh
claude plugin marketplace update chalk
claude plugin update chalk@chalk
```

Then quit Claude Code and start it again, and refresh the board in your browser.

`lib/chalk.js` is built from `../src` with `npm run build`.
