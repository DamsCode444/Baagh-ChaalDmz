declare const __GAME_ORIGIN__: string;
export type Player = {
  id?: string;
  name: string;
  rating: number;
  games: number;
  bio: string;
  admin?: boolean;
};
export async function api<T>(route: string, body?: object): Promise<T> {
  const response = await fetch(__GAME_ORIGIN__ + "/api/" + route, {
    credentials: "include",
    ...(body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw Error("Game service unavailable. Please retry.");
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed");
  return data;
}
export type Summary = {
  games: number;
  moves: number;
  wins: number;
  xp: number;
  timed: number;
  duration: number;
  average: number;
  tigers: number;
  tigerWins: number;
  goats: number;
  goatWins: number;
  traps: number;
  best: number;
  gear: Record<string, string>;
};
export const tier = (n: number) =>
  ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Master", "Grandmaster"][
    [1000, 1200, 1500, 1800, 2100, 2400].filter((i) => n >= i).length
  ];
export const percent = (wins = 0, games = 0) => (games ? Math.round((wins * 100) / games) + "%" : "—");
