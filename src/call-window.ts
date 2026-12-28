/** Minutes before and after the scheduled start during which a call can be joined. */
export type JoinWindow = { early: number; late: number };
export const defaultJoinWindow: JoinWindow = { early: 10, late: 60 };
export type JoinWindowEnv = {
  CALL_JOIN_EARLY_MINUTES?: string;
  CALL_JOIN_LATE_MINUTES?: string;
  FILES_PREFIX?: string;
};
const DAY = 1440;
const SHORTEST_LATE = 5;

/** The deployed window. Only the dev and qa environments can be wider than the defaults. */
export function readJoinWindow(env: JoinWindowEnv): JoinWindow {
  const testing = env.FILES_PREFIX === "dev/" || env.FILES_PREFIX === "qa/";
  const minutes = (value: string | undefined, least: number, standard: number) => {
    const text = String(value ?? "").trim();
    const most = testing ? DAY : standard;
    return /^\d{1,4}$/.test(text) && +text >= least && +text <= most ? +text : standard;
  };
  return {
    early: minutes(env.CALL_JOIN_EARLY_MINUTES, 0, defaultJoinWindow.early),
    late: minutes(env.CALL_JOIN_LATE_MINUTES, SHORTEST_LATE, defaultJoinWindow.late),
  };
}
