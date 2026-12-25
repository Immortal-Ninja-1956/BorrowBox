import { BookOpen, Laptop, Sofa, Shirt, Trophy, Package } from "lucide-react";
import { categoryTiles, type Category } from "./categories";
import { conditions } from "@shared/validation";

const metadata = {
  Books: { icon: BookOpen, desc: "Textbooks, novels, notes" },
  Electronics: { icon: Laptop, desc: "Gadgets, accessories, chargers" },
  Furniture: { icon: Sofa, desc: "Chairs, study tables, lamps" },
  Clothing: { icon: Shirt, desc: "Lab coats, jerseys, casuals" },
  Sports: { icon: Trophy, desc: "Rackets, balls, gym gear" },
  Other: { icon: Package, desc: "Miscellaneous campus items" },
} satisfies Record<Category, { icon: typeof Package; desc: string }>;

export const categoryMetadata = categoryTiles.map(([name]) => ({
  name,
  ...metadata[name],
}));
export function getCategoryMeta(category?: string | null) {
  return (
    categoryMetadata.find(entry => entry.name === category) ?? metadata.Other
  );
}

const descriptions = {
  New: "Unused in original packaging",
  "Like New": "Excellent condition, barely used",
  Good: "Fully functional, minor wear & tear",
  Fair: "Visible wear, still works",
  Poor: "Heavy wear or repairs needed",
};
export const conditionMetadata = conditions.map(name => ({
  name,
  desc: descriptions[name],
}));
