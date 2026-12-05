import { normalizeSearch } from "./foodSearch";

export const GENERIC_FOOD_IMAGE = "pot_of_food";

/** Original packaging illustrations; other images are the Fluent Emoji WebP set. */
export const PACKAGED_IMAGES = new Set([
  "protein_bar", "snack_bag", "yogurt_pot", "protein_shake",
  "cereal_box", "noodle_cup", "spread_jar", "food_package",
]);

// Match the product type before its flavour (e.g. chocolate chip protein bars).
const RULES: readonly [RegExp, string][] = [
  [/\b(?:(?:protein|energy|nutrition|granola|muesli|cereal|snack|breakfast|meal replacement)\s+bars?|bars?\s+(?:of\s+)?protein)\b/, "protein_bar"],
  [/\b(?:protein|whey|casein|collagen)\b.*\b(?:powder|isolate|concentrate)\b/, "food_package"],
  [/\b(?:shakes?|smoothies?|protein\s+(?:drinks?|milk))\b/, "protein_shake"],
  [/\b(?:yogh?urts?|skyr)\b/, "yogurt_pot"],
  [/\b(?:(?:instant|cup|pot)\s+(?:noodles?|ramen)|(?:noodles?|ramen)\s+cup)\b/, "noodle_cup"],
  [/\b(?:peanut butter|almond butter|nut butter|hazelnut spread|jam|marmalade|vegemite|marmite)\b/, "spread_jar"],
  [/\b(?:crisps|(?:potato|corn|tortilla|protein|lentil)\s+chips|chips|pretzels|rice cakes|crackers|trail mix|jerky)\b/, "snack_bag"],
  [/\b(?:granola|muesli|cereals?|corn\s*flakes|weet\s*(?:bix|abix)|porridge|oats|oatmeal)\b/, "cereal_box"],
  [/\b(?:canned|tinned)\b/, "canned_food"],
  [/\b(?:ready meals?|microwave meals?|frozen meals?|meal trays?)\b/, "bento_box"],
  [/\b(?:ice cream|gelato)\b/, "ice_cream"],
  [/\b(?:popcorn)\b/, "popcorn"],
  [/\b(?:cookies?|biscuits?)\b/, "cookie"],
  [/\b(?:chocolate)\b/, "chocolate_bar"],
  [/\b(?:sweets|candy|gummies)\b/, "candy"],
  [/\b(?:cheese)\b/, "cheese_wedge"],
  [/\b(?:milk|kefir)\b/, "glass_of_milk"],
  [/\b(?:juice)\b/, "beverage_box"],
  [/\b(?:soda|cola|soft drink|energy drink|sports drink)\b/, "cup_with_straw"],
  [/\b(?:nuts|almonds|cashews|peanuts|pistachios)\b/, "peanuts"],
  [/\b(?:hummus|houmous|dips?|sauces?|salsa|dressing)\b/, "jar"],
  [/\b(?:packaged|packed|packet|pouch)\b/, "food_package"],
];

/** Brand-independent illustration inferred from the food name, never its nutrition. */
export function inferFoodImage(name: string): string {
  const normalized = normalizeSearch(name).replace(/[-_–—]/g, " ");
  return RULES.find(([pattern]) => pattern.test(normalized))?.[1] ?? GENERIC_FOOD_IMAGE;
}

/** Upgrade old generic custom icons while preserving any specific saved illustration. */
export function customFoodImage(food: { name: string; image?: unknown }): string {
  return typeof food.image === "string" && food.image && food.image !== GENERIC_FOOD_IMAGE
    ? food.image
    : inferFoodImage(food.name);
}

export function foodImagePath(image: string): string {
  return `/foods/${image}.${PACKAGED_IMAGES.has(image) ? "svg" : "webp"}`;
}
