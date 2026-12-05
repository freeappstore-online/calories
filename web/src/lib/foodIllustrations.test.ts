import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildCustomFood, getCustomFoods, imageFor } from "./customFoods";
import { foodImagePath, inferFoodImage, PACKAGED_IMAGES } from "./foodIllustrations";

afterEach(() => vi.unstubAllGlobals());

describe("packaged food illustrations", () => {
  it.each([
    ["S'mores Flavour Protein Bar (Quest)", "protein_bar"],
    ["Chocolate Chip Protein Bar", "protein_bar"],
    ["Peanut Butter Granola Bars", "protein_bar"],
    ["HIGH-PROTEIN BAR", "protein_bar"],
    ["Chocolate protein shake", "protein_shake"],
    ["Vanilla whey protein isolate powder", "food_package"],
    ["Strawberry Greek yoghurt", "yogurt_pot"],
    ["Vanilla yogurt", "yogurt_pot"],
    ["Sea Salt Potato Chips", "snack_bag"],
    ["Chocolate granola", "cereal_box"],
    ["Chicken instant noodles", "noodle_cup"],
    ["Crunchy peanut butter", "spread_jar"],
    ["Canned tuna", "canned_food"],
    ["Chocolate chip cookies", "cookie"],
    ["Chocolate ice cream", "ice_cream"],
    ["Packed lentils", "food_package"],
    ["Barbecue chicken", "pot_of_food"],
    ["Homemade lunch", "pot_of_food"],
    ["", "pot_of_food"],
  ])("matches %s by product type", (name, expected) => {
    expect(inferFoodImage(name)).toBe(expected);
    expect(existsSync(fileURLToPath(new URL(`../../public${foodImagePath(expected)}`, import.meta.url)))).toBe(true);
  });

  it("ships every packaged illustration", () => {
    for (const name of PACKAGED_IMAGES) {
      expect(existsSync(fileURLToPath(new URL(`../../public${foodImagePath(name)}`, import.meta.url)))).toBe(true);
    }
  });

  it("upgrades saved generic icons without writing or changing nutrition", () => {
    const food = buildCustomFood({
      name: "S'mores Flavour Protein Bar (Quest)", servingLabel: "60 g", servingGrams: 60,
      perServing: { calories: 182, protein: 21, carbs: 4, fat: 7 },
    });
    expect(food.image).toBe("protein_bar");
    const legacy = { ...food, image: "pot_of_food" };
    const raw = JSON.stringify([legacy]);
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => raw, setItem });
    expect(getCustomFoods()).toEqual([food]);
    expect(imageFor(food.id, food.name)).toBe("protein_bar");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("preserves specific images and uses logged names for deleted custom foods", () => {
    const food = buildCustomFood({ name: "My protein bar", servingLabel: "1 bar", servingGrams: 60, perServing: { calories: 182 } });
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify([{ ...food, image: "cookie" }]) });
    expect(imageFor(food.id)).toBe("cookie");
    expect(imageFor("custom:deleted", "Quest protein bar")).toBe("protein_bar");
    expect(imageFor("custom:deleted")).toBe("pot_of_food");
    expect(imageFor("apple", "Protein bar")).toBe("red_apple");
    expect(imageFor(null, "Protein bar")).toBeUndefined();
  });

  it.each([null, 42, {}, false])("recovers a stored custom food with malformed image %j", (image) => {
    const food = buildCustomFood({ name: "Protein bar", servingLabel: "1 bar", servingGrams: 60, perServing: { calories: 182 } });
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify([{ ...food, image }]) });
    expect(getCustomFoods()).toEqual([food]);
    expect(imageFor(food.id)).toBe("protein_bar");
  });
});
