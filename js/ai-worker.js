importScripts("rules.js", "ai.js");
onmessage = ({ data }) => {
  postMessage({ id: data.id, move: AI.chooseMove(data.game, data.game.turn, data.depth) });
};
