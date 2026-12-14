// Local state and undo history. Online state is owned by the server.
const GameController = (() => {
  const R = typeof Rules !== "undefined" ? Rules : require("./rules.js");
  class LocalMatch {
    constructor() { this.reset(); }
    reset() { this.game = R.newGame(); this.history = []; this.moves = []; return this.game; }
    play(request) {
      const turn = this.game.turn;
      const move = R.play(this.game, request);
      this.history.push({turn});
      this.moves.push(move);
      return move;
    }
    undoIndex(computerSide = null) {
      let i = this.history.length - 1;
      while (i >= 0 && computerSide && this.history[i].turn === computerSide) i--;
      return i;
    }
    undo(index) {
      if (!Number.isInteger(index) || index < 0 || index >= this.history.length) return null;
      this.moves.length = this.history.length = index;
      this.game = R.newGame();
      for (const action of this.moves) R.play(this.game, action);
      return this.game;
    }
  }
  return { LocalMatch };
})();
if (typeof module !== "undefined") module.exports = GameController;
