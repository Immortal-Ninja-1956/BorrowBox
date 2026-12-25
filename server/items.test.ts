import { expect, it } from "vitest";
import { listingFields, recordId } from "../shared/validation";

it("shares exact create and edit bounds, including the stored Poor condition", () => {
  const listing = { title:"  गणित  ", amount:"0.01", condition:"Poor", category:"x".repeat(100) };
  expect(listingFields.parse(listing).title).toBe("गणित");
  for (const patch of [{ title:"  " }, { amount:"0" }, { description:"x".repeat(4001) },
    { title:"x".repeat(256) }, { category:"x".repeat(101) }, { condition:"broken" }]) {
    expect(listingFields.safeParse({...listing,...patch}).success).toBe(false);
    expect(listingFields.partial().safeParse(patch).success).toBe(false);
  }
  for (const id of [0,-1,1.2,2147483648]) expect(recordId.safeParse(id).success).toBe(false);
});
