import { useId } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";

interface StarRatingProps {
  rating: number;
  onRatingChange?: (rating: number) => void;
  maxRating?: number;
  className?: string;
  size?: number;
  disabled?: boolean;
}

export function StarRating({
  rating,
  onRatingChange,
  maxRating = 5,
  className,
  size = 20,
  disabled = false,
}: StarRatingProps) {
  const group = useId();
  const readOnly = disabled || !onRatingChange;
  return (
    <div
      className={cn("flex items-center", readOnly && "gap-1", className)}
      role={readOnly ? "img" : "radiogroup"}
      aria-label={readOnly ? `${rating} out of ${maxRating} stars` : "Rating"}
    >
      {Array.from({ length: maxRating }, (_, i) => {
        const value = i + 1;
        const star = (
          <Star
            key={value}
            aria-hidden="true"
            size={size}
            className={
              value <= rating
                ? "fill-amber-400 text-amber-700 dark:text-amber-400"
                : "text-muted-foreground"
            }
          />
        );
        if (readOnly) return star;
        return (
          <label
            key={value}
            className="relative grid min-h-11 min-w-9 flex-1 cursor-pointer place-items-center rounded-md has-focus-visible:outline-2 has-focus-visible:outline-ring hover:bg-muted sm:min-w-11"
          >
            <input
              type="radio"
              className="sr-only"
              name={group}
              value={value}
              aria-label={`${value} ${value === 1 ? "star" : "stars"}`}
              checked={rating === value}
              onChange={() => onRatingChange(value)}
            />
            {star}
          </label>
        );
      })}
    </div>
  );
}
