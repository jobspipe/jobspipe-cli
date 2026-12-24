import { createInterface } from "node:readline";

export function newPicker(rows) {
  return { rows, cursor: 0, showFiles: false, stage: "pick", notes: [], canSignIn: false, outcome: undefined };
}

function pressWhilePicking(state, key) {
  switch (key) {
    case "up":
    case "k":
      return { ...state, cursor: Math.max(0, state.cursor - 1) };
    case "down":
    case "j":
      return { ...state, cursor: Math.min(state.rows.length - 1, state.cursor + 1) };
    case "space":
      return { ...state, rows: state.rows.map((row, i) => (i === state.cursor ? { ...row, on: !row.on } : row)) };
    case "d":
      return { ...state, showFiles: !state.showFiles };
    case "enter":
      return { ...state, outcome: "accept" };
    case "q":
    case "escape":
    case "ctrl-c":
      return { ...state, outcome: "cancel" };
    default:
      return state;
  }
}

function pressWhenDone(state, key) {
  if (key === "s" && state.canSignIn) return { ...state, outcome: "sign-in" };
  return ["enter", "q", "escape", "ctrl-c"].includes(key) ? { ...state, outcome: "finish" } : state;
}

export function pressKey(state, key) {
  if (state.stage === "pick") return pressWhilePicking(state, key);
  return state.stage === "done" ? pressWhenDone(state, key) : state;
}

export function confirm(question) {
  const reader = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    reader.on("close", () => resolve(false));
    reader.question(`${question} [y/N] `, (answer) => {
      resolve(/^y(es)?$/i.test(answer.trim()));
      reader.close();
    });
  });
}
