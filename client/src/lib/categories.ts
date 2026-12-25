export const categoryTiles = [
  ["Books", "#efeaff"],
  ["Electronics", "#ffe9db"],
  ["Furniture", "#ddf4ec"],
  ["Clothing", "#ffeadf"],
  ["Sports", "#e2eeff"],
  ["Other", "#fff2cd"],
] as const;
export type Category = (typeof categoryTiles)[number][0];
