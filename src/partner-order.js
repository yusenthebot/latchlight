// Only the opening search permits a partner to leave formation. After power-up,
// ordinary co-op tasks and both players' rescue interactions take precedence.
export function canOrderPartner(state, human, bot) {
  return state?.chapter === 1 && state.stage === "search" &&
    !!human?.hp && !!bot?.hp && state.starterSeat == null && !bot.looting;
}
