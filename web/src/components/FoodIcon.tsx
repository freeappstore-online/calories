import { foodImagePath } from "../lib/foodIllustrations";

/** Fluent food illustrations and original packaged-food icons. */
export default function FoodIcon({ image, size = 40 }: { image: string; size?: number }) {
  return (
    <img
      src={foodImagePath(image)}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className="shrink-0 select-none object-contain"
      draggable={false}
    />
  );
}
